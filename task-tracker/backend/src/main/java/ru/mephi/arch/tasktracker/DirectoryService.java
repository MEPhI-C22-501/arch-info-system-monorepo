package ru.mephi.arch.tasktracker;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;

@Service
public class DirectoryService {
    private final JdbcTemplate db;private final TransactionTemplate tx;private final ObjectMapper json=new ObjectMapper();
    private final String url, tokenUrl, clientId, secret;
    private final boolean dev;
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();

    public DirectoryService(JdbcTemplate db, TransactionTemplate tx,
                            @Value("${app.directory-url:}") String url,
                            @Value("${app.directory-token-url:}") String tokenUrl,
                            @Value("${app.directory-client-id:tracker-directory}") String clientId,
                            @Value("${app.directory-client-secret:}") String secret,
                            @Value("${app.dev-directory:false}") boolean dev) {
        this.db = db;
        this.tx = tx;
        this.url = url;
        this.tokenUrl = tokenUrl;
        this.clientId = clientId;
        this.secret = secret;
        this.dev = dev;
    }
    public Map<String,Object> status(){var meta=db.queryForMap("SELECT version,last_success_at AS \"lastSuccessAt\" FROM directory_meta WHERE singleton=true");
        Map<String,Object> out=new LinkedHashMap<>(meta);out.put("logs",db.queryForList("SELECT id,occurred_at AS \"occurredAt\",duration_ms AS \"durationMs\",success,correlation_id AS \"correlationId\",message FROM sync_log ORDER BY occurred_at DESC LIMIT 50"));
        out.put("teams",db.queryForList("SELECT external_id AS \"id\",display_name AS \"name\",active FROM directory_team ORDER BY display_name"));
        out.put("departments",db.queryForList("SELECT external_id AS \"id\",display_name AS \"name\",active FROM directory_department ORDER BY display_name"));return out;
    }
    @Scheduled(cron="${app.directory-cron}")
    public void scheduled(){if(!url.isBlank())try{sync();}catch(Exception ignored){/* failure is recorded in sync_log */}}
    @SuppressWarnings("unchecked")
    public synchronized Map<String,Object> sync(){
        long start=System.nanoTime();String correlation=ApiAdvice.correlationId();
        try {
            if(url.isBlank())throw new IllegalStateException("directory_url_not_configured");
            String token = serviceToken();
            List<Map<String,Object>> employees=pages("profiles", "items", "includeInactive=true", token);
            List<Map<String,Object>> units=pages("org_units/", "org_units", "allowDeleted=true", token);
            List<Map<String,Object>> users=new ArrayList<>(), teams=new ArrayList<>(), departments=new ArrayList<>();
            Set<String> subjects=new HashSet<>();
            Map<String,Map<String,Object>> org=new HashMap<>();
            for(var unit:units) {
                String id=unit.get("id").toString(); org.put(id,unit);
                Map<String,Object> entry=Map.of("id",id,"name",Objects.toString(unit.get("name"),id),"active",!Boolean.TRUE.equals(unit.get("is_deleted")));
                if("TEAM".equals(unit.get("kind"))) teams.add(entry); else departments.add(entry);
            }
            for(var employee:employees) {
                String sub=Objects.toString(employee.get("userId"),"");
                if(sub.isBlank() || Boolean.TRUE.equals(employee.get("isTechnical"))) continue;
                if(!subjects.add(sub)) throw new IllegalArgumentException("duplicate_account_user_id");
                Map<String,Object> entry=new HashMap<>(); entry.put("id",sub);
                entry.put("name", required(employee,"displayName"));
                entry.put("active","EMPLOYED".equals(employee.get("employmentState"))
                    && "ENABLED".equals(employee.get("accountState")) && Boolean.TRUE.equals(employee.get("isActive")));
                String cursor=Objects.toString(employee.get("orgUnitId"),""); Set<String> visited=new HashSet<>();
                while(org.containsKey(cursor)) {
                    if(!visited.add(cursor)) throw new IllegalArgumentException("org_cycle");
                    var unit=org.get(cursor);
                    if("TEAM".equals(unit.get("kind"))) entry.putIfAbsent("teamId",cursor); else entry.putIfAbsent("departmentId",cursor);
                    cursor=Objects.toString(unit.get("parent_id"),"");
                }
                users.add(entry);
            }
            String nextVersion=java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(List.of(employees,units))));
            // Frequent scheduled checks should not rewrite the entire directory on a cache hit.
            if (db.update("UPDATE directory_meta SET last_success_at=now() WHERE singleton=true AND version=?", nextVersion) == 1) {
                return Map.of("version",nextVersion,"users",users.size(),"teams",teams.size(),"departments",departments.size());
            }
            tx.executeWithoutResult(s->{
                db.update("UPDATE user_cache SET active=false");db.update("UPDATE directory_team SET active=false");db.update("UPDATE directory_department SET active=false");
                for(var e:teams)db.update("INSERT INTO directory_team(external_id,display_name,active) VALUES(?,?,?) ON CONFLICT(external_id) DO UPDATE SET display_name=EXCLUDED.display_name,active=EXCLUDED.active",e.get("id"),e.get("name"),e.get("active"));
                for(var e:departments)db.update("INSERT INTO directory_department(external_id,display_name,active) VALUES(?,?,?) ON CONFLICT(external_id) DO UPDATE SET display_name=EXCLUDED.display_name,active=EXCLUDED.active",e.get("id"),e.get("name"),e.get("active"));
                for(var e:users)db.update("INSERT INTO user_cache(external_user_id,display_name,team_external_id,department_external_id,active,synced_at) VALUES(?,?,?,?,?,?) ON CONFLICT(external_user_id) DO UPDATE SET display_name=EXCLUDED.display_name,team_external_id=EXCLUDED.team_external_id,department_external_id=EXCLUDED.department_external_id,active=EXCLUDED.active,synced_at=EXCLUDED.synced_at",e.get("id"),e.get("name"),e.get("teamId"),e.get("departmentId"),e.get("active"),OffsetDateTime.now(ZoneOffset.UTC));
                db.update("UPDATE directory_meta SET version=?,last_success_at=? WHERE singleton=true",nextVersion,OffsetDateTime.now(ZoneOffset.UTC));
            });
            log(true,"synced version "+nextVersion,start,correlation);
            return Map.of("version",nextVersion,"users",users.size(),"teams",teams.size(),"departments",departments.size());
        } catch (Exception e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            // HTTP, JSON and database exceptions can contain profile data or credentials.
            log(false, "directory_error:" + e.getClass().getSimpleName(), start, correlation);
            throw new ApiException(503, "directory", "sync_failed");
        }
    }
    @SuppressWarnings("unchecked")
    private List<Map<String,Object>> pages(String resource, String field, String filter, String token) throws Exception {
        List<Map<String,Object>> all=new ArrayList<>(); Set<String> seen=new HashSet<>(); String page="";
        do {
            if(!seen.add(page)) throw new IllegalArgumentException("page_token_cycle");
            String endpoint=url.replaceAll("/+$", "")+"/v1/"+resource+"?"+filter+"&pageSize=100"+(page.isEmpty()?"":"&pageToken="+URLEncoder.encode(page,StandardCharsets.UTF_8));
            HttpResponse<String> response=null;
            for(int attempt=0;attempt<3;attempt++) {
                var builder=HttpRequest.newBuilder(URI.create(endpoint)).timeout(Duration.ofSeconds(6)).header("Accept","application/json").header("X-Correlation-ID",ApiAdvice.correlationId()).GET();
                if(!token.isBlank()) builder.header("Authorization","Bearer "+token);
                try { response=http.send(builder.build(),HttpResponse.BodyHandlers.ofString());
                    if(response.statusCode()<500 && response.statusCode()!=429) break;
                } catch(java.io.IOException ex) { if(attempt==2) throw ex; }
                if(attempt<2) Thread.sleep(200L*(attempt+1));
            }
            if(response==null || response.statusCode()!=200) throw new IllegalStateException("directory_http_"+(response==null?"unavailable":response.statusCode()));
            Map<String,Object> body=json.readValue(response.body(),Map.class);
            Object collection=body.get(field);
            if(!(collection instanceof List<?>)) throw new IllegalArgumentException("missing_"+resource);
            for(Object row:(List<?>)collection) {
                if(!(row instanceof Map<?,?>)) throw new IllegalArgumentException("invalid_"+resource);
                all.add((Map<String,Object>)row);
            }
            page=Objects.toString(body.get("nextPageToken"),"");
        } while(!page.isEmpty());
        return all;
    }
    private String serviceToken() throws Exception {
        if (tokenUrl.isBlank() || clientId.isBlank() || secret.isBlank()) {
            throw new IllegalStateException("directory_oauth_not_configured");
        }
        String body = "grant_type=client_credentials&client_id=" + URLEncoder.encode(clientId, StandardCharsets.UTF_8)
            + "&client_secret=" + URLEncoder.encode(secret, StandardCharsets.UTF_8);
        var request = HttpRequest.newBuilder(URI.create(tokenUrl)).timeout(Duration.ofSeconds(6))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) throw new IllegalStateException("directory_token_refused");
        String token = json.readTree(response.body()).path("access_token").asText();
        if (token.isBlank()) throw new IllegalStateException("directory_token_missing");
        return token;
    }

    private String required(Map<String,Object> entry,String key){
        Object value=entry.get(key);
        if (!(value instanceof String text) || text.isBlank()) throw new IllegalArgumentException("missing_"+key);
        return text;
    }
    private void log(boolean success,String message,long start,String correlation){
        db.update("INSERT INTO sync_log(id,occurred_at,duration_ms,success,correlation_id,message) VALUES(?,?,?,?,?,?)",UUID.randomUUID(),OffsetDateTime.now(ZoneOffset.UTC),(System.nanoTime()-start)/1_000_000,success,correlation,message);
    }
    @Bean ApplicationRunner devDirectorySeeder(){return args->{
        if (!url.isBlank()) {
            scheduled();
            return;
        }
        if(!dev)return;
        var now=OffsetDateTime.now(ZoneOffset.UTC);
        String[][] people={{"11111111-1111-1111-1111-111111111111","Демо участник"},{"22222222-2222-2222-2222-222222222222","Демо руководитель"},{"33333333-3333-3333-3333-333333333333","Демо администратор"}};
        for(String[] p:people){
            db.update("INSERT INTO user_cache(external_user_id,display_name,active,synced_at) VALUES(?,?,true,?) ON CONFLICT(external_user_id) DO NOTHING",p[0],p[1],now);
        }
        db.update("UPDATE directory_meta SET last_success_at=now() WHERE singleton=true");
    };}
}
