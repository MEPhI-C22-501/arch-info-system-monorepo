Feature: Security check of the API

  Checks of documents/security-check.md that need the running service: a filter or a sort order cannot change the
  query (I-2), markup in a value stays a JSON string (X-3), the service ignores cookies and gives no CORS permission
  to another origin (C-1, C-4), and every answer carries the security headers (X-6).

  Background:
    Given the SQL query from file "testdata/hr.sql" is executed

  Scenario: A filter value with SQL in it is compared as text and the table stays intact
    Given a GET HTTP request
    And the HTTP request is authorized as "reader"
    And the HTTP request contains URL parameters
      """
      filter=name = "x' OR '1'='1"
      """
    When the HTTP request is sent to "/v1/positions/"
    Then an HTTP response is received with status 200
    And the HTTP response contains a value at "/positions"
      """
      []
      """
    Given a GET HTTP request
    And the HTTP request is authorized as "reader"
    When the HTTP request is sent to "/v1/positions/"
    Then an HTTP response is received with status 200
    And the HTTP response contains a value at "/positions/0/code"
      """
      "developer"
      """

  Scenario Outline: A filter or a sort order that is not an expression of the catalog is refused (<case>)
    Given a GET HTTP request
    And the HTTP request is authorized as "reader"
    And the HTTP request contains URL parameters
      """
      <parameter>
      """
    When the HTTP request is sent to "/v1/positions/"
    Then an HTTP response is received with status 400

    Examples:
      | case                         | parameter                                       |
      | statement after the filter   | filter=name = "a"; DROP TABLE positions         |
      | unknown field in the filter  | filter=pg_sleep(5) = 1                          |
      | statement in the sort order  | order_by=name; DROP TABLE positions             |
      | expression in the sort order | order_by=(SELECT 1)                             |

  Scenario: Markup in a value is stored and answered as a JSON string
    Given a POST HTTP request
    And the HTTP request is authorized as "hr-admin"
    And the HTTP request contains a body
      """
      {"code": "xss-probe", "name": "<img src=x onerror=alert(1)>"}
      """
    When the HTTP request is sent to "/v1/positions/"
    Then an HTTP response is received with status 201
    And the HTTP response contains headers
      """
      | Header                 | Value            |
      | Content-Type           | application/json |
      | X-Content-Type-Options | nosniff          |
      | Cache-Control          | no-store         |
      """
    And the HTTP response contains a value at "/name"
      """
      "<img src=x onerror=alert(1)>"
      """

  Scenario: A cookie without the Authorization header does not authenticate
    Given a GET HTTP request
    And the HTTP request contains headers
      """
      | Header | Value                                  |
      | Cookie | KEYCLOAK_SESSION=abc; session=whatever |
      """
    When the HTTP request is sent to "/v1/positions/"
    Then an HTTP response is received with status 401

  Scenario: A preflight from another origin gets no CORS permission
    Given a OPTIONS HTTP request
    And the HTTP request contains headers
      """
      | Header                         | Value                       |
      | Origin                         | https://evil.example        |
      | Access-Control-Request-Method  | DELETE                      |
      | Access-Control-Request-Headers | authorization               |
      """
    When the HTTP request is sent to "/v1/positions/1"
    Then the HTTP response has no header "Access-Control-Allow-Origin"
    And the HTTP response has no header "Access-Control-Allow-Credentials"
