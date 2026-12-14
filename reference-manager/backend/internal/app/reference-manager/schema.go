package app

// schemaVersion is the number of the last schema change in deployments/migrations this build needs. The readiness
// answers 503 on an older schema, so a new version gets no traffic before the job of the schema changes has finished
// (FR-RM-31, K-02). Raise it together with a new migration, the test of the package compares it with the files.
const schemaVersion = 14
