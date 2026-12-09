# identity-customer-data-service
Lightweight, extensible Customer Data Directory (CDD) built to power personalized experiences through unified user profiles and behavior insights.

# ⚡ Quickstart

### ✅ Prerequisites

- Go 1.26+
- cURL
- Docker — only if you run CDD on an external database or ActiveMQ. The inbuilt
  database and the in-memory queue need nothing extra.

---
### 🛠️ Configuration Steps

1. Set up CDD and the Identity Server
    - Follow [Local Development Setup](docs/guides/local-development.md), which builds a pack from
      your checkout, or [On-Premises Installation](docs/guides/on-prem-installation.md).
    - CDD needs no application of its own in the Identity Server: as each organization enables CDD,
      the Identity Server creates the client credentials CDD uses for it. See
      [Service Credentials](docs/guides/service-credentials.md).

2. Set the sync password
    - `AUTH_SERVER_ADMIN_PASSWORD` is the password the Identity Server presents on the CDD sync
      endpoints. It must equal `admin_password` in the `[customer_data_service]` block of the
      Identity Server's `deployment.toml`. It is a shared secret that CDD checks itself, not the
      password of an Identity Server user.

3. Create the environment file
    - In a pack, fill in `repository/conf/secrets.env`; `cdd start` reads it.
    - When you run the server from source, it loads every `config/*.env` file relative to the
      working directory instead. From the repository root, create **config/dev.env**:
      ```bash
         ENV=dev
         LOG_LEVEL=DEBUG
         SERVICE_CREDENTIALS_ENCRYPTION_KEY=<openssl rand -base64 32>
         AUTH_SERVER_ADMIN_PASSWORD=<the admin_password of the Identity Server>
      ```
      Add `DB_PASSWORD` or `BROKER_PASSWORD` only with an external database or a message broker.

4. Create an application to call the APIs from
    - Register an M2M application for your backend. Use a separate M2M application for
      administration (profile attributes, unification rules, consent categories, settings), and
      don't give those scopes to the application your customer-facing backend uses.
    - Under **API Authorization**, authorize the API resources you need:

      | API resource | Scopes |
      |---|---|
      | Customer Data Service profile management API | `internal_cds_profile_view`, `internal_cds_profile_create`, `internal_cds_profile_update`, `internal_cds_profile_delete`, `internal_cds_profile_link`, `internal_cds_profile_consent_view`, `internal_cds_profile_consent_update` |
      | Customer Data Service profile schema attribute management API | `internal_cds_profile_schema_view`, `internal_cds_profile_schema_create`, `internal_cds_profile_schema_update`, `internal_cds_profile_schema_delete`, `internal_cds_profile_schema_share_view`, `internal_cds_profile_schema_share_update` |
      | Customer Data Service profile unification rule management API | `internal_cds_unification_rule_view`, `internal_cds_unification_rule_create`, `internal_cds_unification_rule_update`, `internal_cds_unification_rule_delete`, `internal_cds_unification_rule_share_view`, `internal_cds_unification_rule_share_update` |
      | Customer Data Service config management API | `internal_cds_admin_config_view`, `internal_cds_admin_config_update` |
      | Customer Data Service identity resolution API | `internal_cds_identity_resolution_view`, `internal_cds_identity_resolution_update` |
      | Customer Data Service consent category management API | `internal_cds_consent_category_view`, `internal_cds_consent_category_create`, `internal_cds_consent_category_update`, `internal_cds_consent_category_delete` |
      | Customer Data Service organization management API | `internal_cds_organization_view`, `internal_cds_organization_update` |

      In a child organization, each operation needs the matching `internal_org_cds_*` scope,
      held by the API resources whose names end with **(organization)**. A child organization
      can read, but not change, settings, profile attributes and unification rules. See
      [Organizations](docs/concepts/organizations.md).
    - Under **Protocol**, set the access token type to **JWT** and add `iam-cds` to the
      **Audience**. CDD accepts only JWT access tokens issued for the organization with
      `iam-cds` in their audience; only the Console calls it with an opaque token.

5. Obtain a token for the application
    - Request the scopes your use case needs.
    - A token that is not such a JWT gets a 401 (`CDS-10002`). A valid token without the scope
      an operation needs gets a 403 (`CDS-10003`).

🎯 Include only the scopes you need in your token request.

```bash
curl --location 'https://localhost:9443/oauth2/token' \
--header 'Authorization: Basic <Base64Encoded(CLIENT_ID:CLIENT_SECRET)>' \
--header 'Content-Type: application/x-www-form-urlencoded' \
--data-urlencode 'grant_type=client_credentials' \
--data-urlencode 'scope=internal_cds_profile_update internal_cds_profile_delete internal_cds_profile_view internal_cds_profile_create'
```

6. Use the token obtained from token request call in Authorization header when calling CDD APIs.

`Authorization: Bearer <access_token>`

---

## 📨 Message Queue

By default CDD uses an **in-memory queue** — no extra setup needed. For production or multi-instance deployments, switch to ActiveMQ for durable message delivery.

### Using ActiveMQ

```bash
docker run -d -p 61613:61613 --name activemq \
  -e ACTIVEMQ_ADMIN_LOGIN=admin \
  -e ACTIVEMQ_ADMIN_PASSWORD=admin \
  rmohr/activemq
```

Set `BROKER_PASSWORD` in your `secrets.env` and update `deployment.yaml`:

```yaml
message_queue:
  type: "activemq"
  broker:
    addr: "localhost:61613"
    username: "admin"
    password: "${BROKER_PASSWORD}"
    profile_queue_name: "/queue/cds-profile-unification"
    schema_sync_queue_name: "/queue/cds-schema-sync"
```

To plug in a different broker (Kafka, RabbitMQ, SQS, etc.) see [docs/guides/extending-queue-providers.md](docs/guides/extending-queue-providers.md).

---

## 🗄 Database

CDD runs on any of five datasources, selected by `datasource.type` in
`repository/conf/deployment.yaml`.

| | Option A — inbuilt (SQLite) | Option B — PostgreSQL | Option C — MySQL | Option D — SQL Server | Option E — Oracle |
|---|---|---|---|---|---|
| Setup | none | run a server, apply the DDL | run a server, apply the DDL | run a server, apply the DDL | run a server, apply the DDL |
| `datasource.type` | `sqlite` (the default) | `postgres` | `mysql` | `mssql` | `oracle` |
| Best for | local development, demos, evaluation | production, multi-instance deployments | production, multi-instance deployments | production, multi-instance deployments | production, multi-instance deployments |

### Option A: the inbuilt database

Set the datasource type and start the server. It creates the database file and
its schema on first start, so there is nothing to install and no DDL to run:

```yaml
datasource:
  type: "sqlite"
```

Leaving `datasource.type` out selects the inbuilt database as well. The pack's
`deployment.yaml` sets `sqlite`. The development `deployment.yaml` in this repository
(`config/repository/conf/`) sets `postgres` explicitly, so edit it to switch.

The database lives at `repository/database/cds.db`, relative to the CDD home
directory. Set `datasource.sqlite.path` to put it elsewhere.

The inbuilt database is a single file written by a single process. Use PostgreSQL
instead when you need any of the following:

- More than one CDD instance against the same data. SQLite is not shared storage,
  so more than one replica requires an external database.
- Trigram-accelerated `co` (contains) and `sw` (starts with) profile filters.
  These work on the inbuilt database but scan the table, since SQLite has no
  `pg_trgm` or GIN indexes.
- Case-insensitive matching beyond ASCII. SQLite's `LIKE` — which stands in for
  PostgreSQL's `ILIKE` — is case-insensitive for ASCII characters only.
- `VARCHAR(n)` length enforcement, which SQLite does not apply.

### Option B: PostgreSQL

```bash
docker run -d -p 5432:5432 --name postgres \
  -e POSTGRES_USER=cdsuser \
  -e POSTGRES_PASSWORD=cdspwd \
  -e POSTGRES_DB=cdsdb \
  postgres
```

Apply the schema. It creates the `pg_trgm` extension, so the user that applies it
needs permission to create extensions, or a database administrator creates the
extension first:

```bash
docker exec -i postgres psql -U cdsuser -d cdsdb < dbscripts/postgres.sql
```

Set `DB_PASSWORD=cdspwd` in your `secrets.env`, and point the datasource at it:

```yaml
datasource:
  type: "postgres"
  hostname: "localhost"
  port: 5432
  username: "cdsuser"
  password: "${DB_PASSWORD}"
  name: "cdsdb"
  sslmode: disable
```

### Option C: MySQL

MySQL 8.0.17 or later is required. Start a server and apply the schema:

```bash
docker run -d -p 3306:3306 --name mysql \
  -e MYSQL_ROOT_PASSWORD=rootpwd \
  -e MYSQL_USER=cdsuser \
  -e MYSQL_PASSWORD=cdspwd \
  -e MYSQL_DATABASE=cdsdb \
  mysql:8.0

docker exec -i mysql mysql -ucdsuser -pcdspwd cdsdb < dbscripts/mysql.sql
```

Point the datasource at it. The `hostname`, `port`, `username`, `password` and `name`
settings are shared with PostgreSQL. `port` defaults to 3306 when left out.

```yaml
datasource:
  type: "mysql"
  hostname: "localhost"
  port: 3306
  username: "cdsuser"
  password: "${DB_PASSWORD}"
  name: "cdsdb"
  sslmode: disable
```

`sslmode` takes the PostgreSQL names. `disable` (or leaving it out) uses no TLS,
`require` encrypts without verifying the server certificate, and `verify-ca` and
`verify-full` verify it. Connection pool settings go under `datasource.mysql`, with
the same names as `datasource.postgres`.

Two behaviors differ from PostgreSQL. The schema uses a binary collation, so
matching is case-sensitive everywhere, including the `co` and `sw` filters. And
`blocking_keys` is not partitioned, because MySQL does not allow a foreign key on a
partitioned table.

### Option D: SQL Server

SQL Server 2022 or later is required. Create a database with the binary collation the
schema expects, then apply the schema:

```bash
docker run -d -p 1433:1433 --name mssql \
  -e ACCEPT_EULA=Y \
  -e MSSQL_SA_PASSWORD='Cds_Passw0rd!' \
  mcr.microsoft.com/mssql/server:2022-latest

docker exec mssql /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P 'Cds_Passw0rd!' \
  -Q "CREATE DATABASE cdsdb COLLATE Latin1_General_100_BIN2"

docker exec -i mssql /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P 'Cds_Passw0rd!' \
  -d cdsdb < dbscripts/mssql.sql
```

Point the datasource at it. The shared settings apply, and `port` defaults to 1433:

```yaml
datasource:
  type: "mssql"
  hostname: "localhost"
  port: 1433
  username: "sa"
  password: "${DB_PASSWORD}"
  name: "cdsdb"
  sslmode: require
```

`sslmode` takes the same names as for MySQL. Connection pool settings go under
`datasource.mssql`.

The behaviors that differ from PostgreSQL are the ones listed for MySQL: matching is
case-sensitive, and `blocking_keys` is not partitioned. Two more apply to SQL Server.
It allows 2100 parameters in a statement, so CDD splits its large inserts into smaller
ones. And it rejects two cascading foreign keys from `review_tasks` to `profiles`, so
deleting a profile also deletes the review tasks that name it as a candidate, in the
same statement.

### Option E: Oracle

Oracle Database 21c and 23ai are supported, and one schema serves both. 19c is not
supported, because the schema uses the JSON column type that 21c introduced. Run
CDD in a pluggable database, as a user that owns its tables. The example starts 23ai
Free, whose pluggable database is `FREEPDB1`, and applies the schema as the application
user:

```bash
docker run -d -p 1521:1521 --name oracle \
  -e ORACLE_PASSWORD=rootpwd \
  -e APP_USER=cdsuser \
  -e APP_USER_PASSWORD=cdspwd \
  gvenzl/oracle-free:23-slim

docker exec -i oracle sqlplus -S cdsuser/cdspwd@//localhost:1521/FREEPDB1 < dbscripts/oracle.sql
```

The script is one PL/SQL block that skips what exists, so running it again is safe.
Point the datasource at it. The shared settings apply, `port` defaults to 1521, and
`name` is the service name of the pluggable database:

```yaml
datasource:
  type: "oracle"
  hostname: "localhost"
  port: 1521
  username: "cdsuser"
  password: "${DB_PASSWORD}"
  name: "FREEPDB1"
  sslmode: disable
```

`sslmode` takes the same names as for MySQL. A mode other than `disable` needs a
listener that serves TLS. Connection pool settings go under `datasource.oracle`.

The behaviors that differ from PostgreSQL are the ones listed for MySQL: matching is
case-sensitive, and `blocking_keys` is not partitioned. Two more apply to Oracle. It
stores an empty string as NULL, so CDD reads a NULL back as an empty string in the few
columns that can hold one. And before 23ai it has no multi-row `VALUES`, so CDD writes
rows that arrive in a batch one statement at a time.

---

## 🏗 Build and Run

### 🛠 Step 1: Build the distribution

```bash
make dist
```

This produces one pack per supported platform in `target/dist/`, with their
checksums and the release metadata:

```
choreo-cdd-linux-amd64-<version>.zip
choreo-cdd-linux-arm64-<version>.zip
choreo-cdd-darwin-amd64-<version>.zip
choreo-cdd-darwin-arm64-<version>.zip
choreo-cdd-windows-amd64-<version>.zip
```

`make build` compiles the binary for the host platform alone, which is faster
when all you want is a compile check.

---

### ▶️ Step 2: Install and run

```bash
unzip target/dist/choreo-cdd-linux-amd64-<version>.zip -d /opt
cd /opt/choreo-cdd-<version>

bin/start.sh     # runs in the foreground; Ctrl+C stops it
```

On Windows, run `bin\start.bat` instead.

Then switch CDD on in the Identity Server with one `[customer_data_service]`
block in its `deployment.toml`.

See [On-Prem Installation](docs/guides/on-prem-installation.md) for both
onboarding paths, configuring CDD, switching it on in the Identity Server,
running it as a service, and certificates.

---
