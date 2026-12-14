// runtime configuration of the panel in minikube, mounted over /admin/js/config.js of the image
window.RM_CONFIG = {
  apiBase: '/v1',
  keycloak: {
    url: 'http://keycloak.localhost:8480',
    realm: 'arch-info-system',
    clientId: 'reference-manager-ui',
    // the client whose roles are read from resource_access besides the realm roles
    rolesClient: 'reference-manager',
  },
};
