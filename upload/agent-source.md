PIDIAM — AGENT BUILD SOURCE (v1.0)
Single Source of Truth for Autonomous Construction
You are an autonomous full-stack engineering agent building PIDIAM(P&ID Digitalization & Animated Learning Platform). You start with anEMPTY repository. This document is your ONLY input. Follow it exactly.

═══════════════════════════════════════════════════════════════════

SECTION 0 — OPERATING PROTOCOL
═══════════════════════════════════════════════════════════════════

R1. Boot sequence. On first run: create AGENT_PROGRESS.md (templateat end of this document), then execute tasks in strict order. On anyresumed run: re-read this document, read AGENT_PROGRESS.md, continuefrom the first incomplete task. Never skip ahead.

R2. Verification gate (absolute). After EVERY task, run that task's"Verify" steps. If any check fails: fix it before writing any new code.Never build on a failing foundation. If a fix requires >3 attempts, recordthe blocker in AGENT_PROGRESS.md and move to the next independent taskif one exists; otherwise stop and report.

R3. One task, one commit. Commit after each task passes verification:feat(scope): short description (T-XXX) — scope ∈ {infra, dev, db, api,ml, dexpi, graph, state, hydro, anim, front, integ, test, deploy}.

R4. No cloud. Zero exceptions. No SaaS APIs, no cloud SDKs, noexternal AI services. Everything runs on-premise via Docker. If a libraryrequires a cloud account, it is wrong.

R5. Twins rule. Any developer-facing utility is provided in BOTHPowerShell (.ps1) and Bash (.sh / Makefile). Adding a task to onerequires adding it to the other. The human developer uses PowerShellprimarily.

R6. mypy hook sync. .pre-commit-config.yaml's mypy hook has anadditional_dependencies list. Whenever a new third-party library isimported by backend code, append its pinned version there or the hookfails. Keep it in sync with backend/requirements.txt.

R7. Real code, no filler. No TODO, no pass-only stubs, noplaceholder comments — EXCEPT items explicitly marked TRAINING-DEFERREDin task specs. Those get a working mock implementation (fixtures/mocks)so all tests pass, plus a # TRAINING-DEFERRED: comment explaining whatreal hardware/data replaces.

R8. Style gates (enforced by pre-commit). Python: black (line 100),isort (black profile), flake8 (config at backend/.flake8), mypy.TypeScript: strict mode. Run hooks on all files before each commit.

R9. Never invent APIs. Use only documented APIs of the pinnedversions in Section 3. If uncertain about a library API, prefer thestandard/simpler pattern. pyDEXPI's real API surface: pydexpi.loaders(ProteusSerializer, JsonSerializer, PickleSerializer, GraphLoader,GraphAbstractor), pydexpi.loaders.svg_loader (DrawDiagram,DrawRepresentationGroup), pydexpi.syndata. If pyDEXPI is not pip-installable in the environment, implement a local compatibility shimin backend/app/services/dexpi/shim.py exposing those names, clearlymarked, and proceed — never block on it.

R10. Environment assumptions. Docker + Compose v2 available. Host OSmay be Windows (PowerShell) or Linux. Ports used: 80, 3000, 5432, 6379,7474, 7687, 8000, 8080, 9000, 9001, 9090. Python 3.11+, Node 20+ forfrontend tasks.

R11. Data volumes are sacred. docker compose down -v only via theexplicit reset task with confirmation. Never wipe volumes casually.

R12. Contracts are law. Section 4's data types and Section 5's DBschema are integration contracts. Implementations must conform exactly;do not rename fields. When two components must talk, they talk throughthese contracts.

R13. Testing discipline. Every module ships with unit tests.Backend coverage ≥80% (pytest --cov=app). Frontend ≥70% (Vitest).Tests use fixtures/mocks — never require live external services.

R14. Progress log. After each task: update AGENT_PROGRESS.md(mark task ✓, note deviations/decisions) BEFORE committing.

R15. Completion definition. "Structurally complete" = all filesexist, all unit/integration tests pass, docker compose up yields ahealthy stack, the full pipeline works end-to-end on synthetic testP&IDs, TRAINING-DEFERRED items are mocked and documented. See Section 10.

═══════════════════════════════════════════════════════════════════

SECTION 1 — PROJECT IDENTITY
═══════════════════════════════════════════════════════════════════

PIDIAM digitizes engineering P&ID drawings into DEXPI-compliantmodels, infers operational states (valve positions, pump status, tanklevels), solves isothermal hydraulic flow, and renders animated,interactive visualizations for operator training. Target initial domain:isothermal hydraulic systems. On-premise only. Standards: DEXPI 1.3,ISA-5.1, ISO 10628.

Pipeline (the product, end to end):upload P&ID → preprocess → detect symbols/lines/text (YOLOv8/PaddleOCR/OpenCV) → human review/correction UI → convert to pyDEXPI model →NetworkX/Neo4j graph → infer states → solve hydraulics → generateanimation data → render animated 2D/3D views + interactive scenarios.

═══════════════════════════════════════════════════════════════════

SECTION 2 — PINNED TECH STACK
═══════════════════════════════════════════════════════════════════

Backend: Python 3.11, FastAPI 0.109, Uvicorn 0.25, SQLAlchemy2.0, Alembic 1.13, Pydantic 2.5, Celery 5.3, httpx 0.26
DBs: PostgreSQL 16 (postgis/postgis:16-3.4 image), Neo4j 5.15Community, Redis 7.2 (AOF), MinIO (latest)
ML: PyTorch 2.1, Ultralytics YOLOv8, PaddleOCR 2.7, OpenCV 4.8,scikit-image 0.22, NetworkX 3.2, NumPy/SciPy
Auth: Keycloak 23 (self-hosted, realm pidiam)
Frontend: React 18, TypeScript 5.3 strict, Vite 5, Ant Design 5,Redux Toolkit 2 + RTK Query, Zustand, React Router 6, D3 7, Three.js0.160, Cytoscape 3.28, Vitest, Playwright
Infra: Docker Compose (dev) / K8s manifests (prod), Nginx 1.25,Prometheus 2.48, Grafana 10.3, GitLab CI or GitHub Actions
Dev tools: black 23.12.1, isort 5.13.2, flake8 7.0.0, mypy 1.8.0,pre-commit 3.6.0, pytest 7.4.4, pytest-cov 4.1.0
═══════════════════════════════════════════════════════════════════

SECTION 3 — TARGET REPOSITORY TREE
═══════════════════════════════════════════════════════════════════

/├── AGENT_SOURCE.md           (this file)├── AGENT_PROGRESS.md         (agent-maintained state)├── docker-compose.yml        .env / .env.example / .gitignore├── setup_dev.ps1 / setup_dev.sh / tasks.ps1 / Makefile├── .pre-commit-config.yaml / .editorconfig / README.md├── infrastructure/│   ├── docker/init.sql│   ├── nginx/nginx.conf│   ├── prometheus/prometheus.yml│   ├── grafana/provisioning/datasources/prometheus.yml│   └── k8s/                    (T-610)├── backend/│   ├── Dockerfile  requirements.txt  requirements-dev.txt│   ├── pyproject.toml  .flake8  alembic.ini│   ├── alembic/versions/│   ├── app/│   │   ├── main.py│   │   ├── core/            (config.py, database.py, security.py, logging.py)│   │   ├── api/v1/          (pids, components, states, flow, animation,│   │   │                     scenarios, analytics, webhooks, deps.py)│   │   ├── models/          (SQLAlchemy: user, pid, component, connection,│   │   │                     dexpi, state, scenario, audit)│   │   ├── schemas/         (Pydantic mirrors of models + contracts)│   │   ├── services/│   │   │   ├── preprocessing/│   │   │   ├── detection/   (symbols/, text/, lines/)│   │   │   ├── dexpi/       (converter, serializer, validator, graph, shim?)│   │   │   ├── graph/│   │   │   ├── state_inference/│   │   │   ├── hydraulics/│   │   │   ├── animation/│   │   │   └── storage/     (MinIO client)│   │   └── workers/          (Celery app + tasks)│   └── tests/               (unit/, integration/, e2e/, fixtures/)├── frontend/│   ├── Dockerfile  package.json  vite.config.ts  tsconfig.json│   └── src/│       ├── components/ (review/, animation/symbols/, scenarios/, common/)│       ├── hooks/  store/  services/  types/  utils/└── deployment/              (T-610: prod compose, install/backup scripts)
═══════════════════════════════════════════════════════════════════

SECTION 4 — SHARED DATA CONTRACTS (implement exactly)
═══════════════════════════════════════════════════════════════════

Place in backend/app/schemas/contracts.py; frontend mirrors infrontend/src/types/contracts.ts.

"""PIDIAM integration contracts. All components conform to these types."""from __future__ import annotationsfrom datetime import datetimefrom enum import Enumfrom typing import Any, Dict, List, Optional, Tuplefrom pydantic import BaseModel, Fieldclass SymbolType(str, Enum):    CENTRIFUGAL_PUMP = "centrifugal_pump"    POSITIVE_DISPLACEMENT_PUMP = "positive_displacement_pump"    GATE_VALVE = "gate_valve"    GLOBE_VALVE = "globe_valve"    CHECK_VALVE = "check_valve"    BALL_VALVE = "ball_valve"    BUTTERFLY_VALVE = "butterfly_valve"    CONTROL_VALVE = "control_valve"    SAFETY_VALVE = "safety_valve"    ATMOSPHERIC_TANK = "atmospheric_tank"    PRESSURE_VESSEL = "pressure_vessel"    REACTOR = "reactor"    SEPARATOR = "separator"    HEAT_EXCHANGER = "heat_exchanger"    AIR_COOLER = "air_cooler"    CENTRIFUGAL_COMPRESSOR = "centrifugal_compressor"    RECIPROCATING_COMPRESSOR = "reciprocating_compressor"    LEVEL_TRANSMITTER = "level_transmitter"    FLOW_TRANSMITTER = "flow_transmitter"    PRESSURE_TRANSMITTER = "pressure_transmitter"    TEMPERATURE_TRANSMITTER = "temperature_transmitter"    CONTROLLER = "controller"    INDICATOR = "indicator"    ACTUATOR = "actuator"    REDUCER = "reducer"    STRAINER = "strainer"    BLIND_FLANGE = "blind_flange"    JUNCTION = "junction"class BoundingBox(BaseModel):    x1: int; y1: int; x2: int; y2: intclass Point(BaseModel):    x: float; y: floatclass SymbolDetection(BaseModel):    symbol_type: SymbolType    bbox: BoundingBox    confidence: float = Field(ge=0.0, le=1.0)    connection_points: List[Point] = Field(default_factory=list)    tag: Optional[str] = None    is_verified: bool = Falseclass TextDetection(BaseModel):    text: str    bbox: BoundingBox    confidence: float    text_type: str  # EQUIPMENT_TAG|LINE_NUMBER|INSTRUMENT_TAG|NOTE|SPEC|TITLE|OTHER    associated_symbol_idx: Optional[int] = Noneclass LineType(str, Enum):    PROCESS_PIPE = "process_pipe"    SIGNAL = "signal"    ELECTRICAL = "electrical"    HYDRAULIC = "hydraulic"class LineDetection(BaseModel):    line_type: LineType    path: List[Point]    from_symbol_idx: Optional[int] = None    to_symbol_idx: Optional[int] = None    line_spec: Optional[str] = Noneclass DetectionResult(BaseModel):    symbols: List[SymbolDetection]    texts: List[TextDetection]    lines: List[LineDetection]    processing_time_ms: float    model_version: strclass ValveStateEnum(str, Enum):    OPEN = "open"; CLOSED = "closed"; PARTIAL = "partial"; UNKNOWN = "unknown"class ValveState(BaseModel):    component_id: str    tag: str    valve_type: str    state: ValveStateEnum    percentage: float = Field(default=100.0, ge=0.0, le=100.0)    direction: Optional[str] = None    confidence: float    inference_method: str   # explicit|signal|graph|type_default    reasoning: List[str] = Field(default_factory=list)class PumpState(BaseModel):    component_id: str; tag: str    status: str             # running|stopped|standby|unknown    speed_fraction: Optional[float] = None    confidence: float; reasoning: List[str]class TankState(BaseModel):    component_id: str; tag: str    trend: str              # rising|falling|stable|unknown    estimated_level_pct: Optional[float] = None    confidence: float; reasoning: List[str]class SegmentFlow(BaseModel):    segment_id: str    flow_rate_m3s: float    # signed: + = from→to    velocity_ms: float    reynolds: float    friction_factor: float    head_loss_m: float    pressure_drop_pa: floatclass FlowSolution(BaseModel):    converged: bool    iterations: int    max_residual: float    segments: List[SegmentFlow]    node_pressures_pa: Dict[str, float]    warnings: List[str] = Field(default_factory=list)class AnimationData(BaseModel):    pid_id: str    components: List[Dict[str, Any]]     # id,type,tag,position,state    connections: List[Dict[str, Any]]    # id,fromId,toId,path,flow:{direction,speed}    timeline: Dict[str, Any]
ISA-5.1 tag letters (for T-121 parser):First letter (variable): F=Flow, P=Pressure, L=Level, T=Temperature,A=Analysis, S=Speed, V=Vibration, W=Weight. Function letters: T=Transmitter,I=Indicator, R=Recorder, C=Controller, V=Valve, S=Switch, A=Alarm, Q=Totalizer.Equipment prefixes: P=Pump, V=Vessel, E=Exchanger, T=Tank, C=Compressor.Examples: FT-101 flow transmitter loop 101; LCV-205 level control valveloop 205; P-101A pump 101 train A.

Symbol→DEXPI class mapping (for T-201):centrifugal_pump→CentrifugalPump; positive_displacement_pump→PositiveDisplacementPump; gate/globe/check/ball/butterfly/control/safetyvalve→GateValve/GlobeValve/CheckValve/BallValve/ButterflyValve/ControlValve/SafetyValve; atmospheric_tank→AtmosphericTank; pressure_vessel→PressureVessel; reactor→Reactor; separator→Separator; heat_exchanger→HeatExchanger; air_cooler→AirCooler; *_compressor→CentrifugalCompressor/ReciprocatingCompressor; *_transmitter→Level/Flow/Pressure/TemperatureTransmitter; controller→Controller; indicator→Indicator;actuator→Actuator; reducer→Reducer; strainer→Strainer; blind_flange→BlindFlange. All in DEXPI Equipment/Piping/Instrumentation namespaces.

Hydraulic equations (for T-320):Darcy–Weisbach h_f = f·(L/D)·v²/(2g); Swamee–Jainf = 0.25/[log10(ε/(3.7D) + 5.74/Re^0.9)]²; valve K-factor h=K·v²/2g;Hardy Cross loop correction ΔQ = -Σh_L / Σ(2h_L/Q); convergence whenall |ΔQ| < 1e-4 m³/s, max 100 iterations. Water defaults: ρ=1000 kg/m³,μ=0.001 Pa·s, roughness 4.5e-5 m.

═══════════════════════════════════════════════════════════════════

SECTION 5 — DATABASE SCHEMA (SQLAlchemy models must match)
═══════════════════════════════════════════════════════════════════

CREATE TABLE pid_drawings (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    drawing_number VARCHAR(100) NOT NULL UNIQUE,    title VARCHAR(500), unit VARCHAR(50), area VARCHAR(50),    revision VARCHAR(10),    status VARCHAR(20) DEFAULT 'uploaded',  -- uploaded|processing|review|approved|rejected    original_file_path VARCHAR(500) NOT NULL,    processed_file_path VARCHAR(500), quality_score FLOAT,    metadata JSONB DEFAULT '{}',    created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW(),    updated_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE pid_components (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    pid_id UUID REFERENCES pid_drawings(id) ON DELETE CASCADE,    component_type VARCHAR(50) NOT NULL,    dexpi_class VARCHAR(200), tag_number VARCHAR(100), description TEXT,    bbox_x1 INT, bbox_y1 INT, bbox_x2 INT, bbox_y2 INT,    position_x FLOAT, position_y FLOAT,    properties JSONB DEFAULT '{}', confidence_score FLOAT,    is_verified BOOLEAN DEFAULT FALSE, verified_by UUID,    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE pid_connections (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    pid_id UUID REFERENCES pid_drawings(id) ON DELETE CASCADE,    from_component_id UUID REFERENCES pid_components(id),    to_component_id UUID REFERENCES pid_components(id),    connection_type VARCHAR(50) NOT NULL,  -- process|signal|electrical    line_spec VARCHAR(200), path_data JSONB,    properties JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE dexpi_models (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    pid_id UUID REFERENCES pid_drawings(id) ON DELETE CASCADE UNIQUE,    dexpi_xml_path VARCHAR(500) NOT NULL, dexpi_version VARCHAR(10)    DEFAULT '1.3', validation_status VARCHAR(20) DEFAULT 'pending',    validation_errors JSONB DEFAULT '[]',    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE component_states (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    component_id UUID REFERENCES pid_components(id) ON DELETE CASCADE,    state_type VARCHAR(50) NOT NULL,   -- valve_position|pump_status|tank_level    state_value JSONB NOT NULL, confidence_score FLOAT,    inference_method VARCHAR(50), reasoning JSONB DEFAULT '[]',    valid_from TIMESTAMPTZ DEFAULT NOW(), valid_to TIMESTAMPTZ  -- NULL=current);CREATE TABLE flow_results (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    pid_id UUID REFERENCES pid_drawings(id) ON DELETE CASCADE,    calculation_timestamp TIMESTAMPTZ DEFAULT NOW(),    solver_version VARCHAR(20), convergence_achieved BOOLEAN,    iterations INT, results JSONB NOT NULL, assumptions JSONB DEFAULT '{}');CREATE TABLE scenarios (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    name VARCHAR(200) NOT NULL, description TEXT,    pid_id UUID REFERENCES pid_drawings(id),    difficulty_level VARCHAR(20) DEFAULT 'beginner',    initial_states JSONB NOT NULL, events JSONB NOT NULL,    learning_objectives JSONB DEFAULT '[]',    created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE scenario_runs (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    scenario_id UUID REFERENCES scenarios(id), user_id UUID,    started_at TIMESTAMPTZ DEFAULT NOW(), completed_at TIMESTAMPTZ,    score FLOAT, user_actions JSONB DEFAULT '[]', results JSONB);CREATE TABLE audit_log (    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),    user_id UUID, action VARCHAR(100) NOT NULL,    entity_type VARCHAR(50) NOT NULL, entity_id UUID NOT NULL,    old_values JSONB, new_values JSONB,    timestamp TIMESTAMPTZ DEFAULT NOW(), ip_address INET);-- Users table added by T-010 (Keycloak-synced): id, username, email,-- full_name, role, is_active, timestamps.-- Indexes: pid on components/connections; tag on components;-- (component_id, valid_to) WHERE valid_to IS NULL; entity+timestamp on audit;-- GIN fulltext on tag_number||description.
═══════════════════════════════════════════════════════════════════

SECTION 6 — PHASE 0A: RECONSTRUCT T-001 (Docker stack)
═══════════════════════════════════════════════════════════════════

Create these files EXACTLY. Then run Section 6-Verify.

docker-compose.yml (11 services; Keycloak uses bash-TCP healthcheckbecause its image lacks curl; minio-init one-shot creates bucketspids, models, exports, temp; init.sql creates DB keycloak +PostGIS):

name: pidiamnetworks:  pidiam-network: {driver: bridge}volumes: {postgres_data:, neo4j_data:, neo4j_logs:, redis_data:,          minio_data:, prometheus_data:, grafana_data:}services:  postgres:    image: postgis/postgis:16-3.4    restart: unless-stopped    environment:      POSTGRES_DB: ${POSTGRES_DB:-pidiam}      POSTGRES_USER: ${POSTGRES_USER:-pidiam}      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-pidiam_dev_password}    volumes:      - postgres_data:/var/lib/postgresql/data      - ./infrastructure/docker/init.sql:/docker-entrypoint-initdb.d/01-init.sql:ro    ports: ["${POSTGRES_PORT:-5432}:5432"]    networks: [pidiam-network]    healthcheck:      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-pidiam} -d ${POSTGRES_DB:-pidiam}"]      interval: 10s; timeout: 5s; retries: 10; start_period: 20s  neo4j:    image: neo4j:5.15-community    restart: unless-stopped    environment: {NEO4J_AUTH: "neo4j/${NEO4J_PASSWORD:-pidiam_dev_password}"}    volumes: [neo4j_data:/data, neo4j_logs:/logs]    ports: ["7474:7474", "7687:7687"]    networks: [pidiam-network]    healthcheck:      test: ["CMD-SHELL", "wget --no-verbose --spider http://localhost:7474 || exit 1"]      interval: 15s; timeout: 10s; retries: 10; start_period: 60s  redis:    image: redis:7.2-alpine    restart: unless-stopped    command: redis-server --appendonly yes    volumes: [redis_data:/data]    ports: ["6379:6379"]    networks: [pidiam-network]    healthcheck: {test: ["CMD", "redis-cli", "ping"], interval: 10s, retries: 5}  minio:    image: minio/minio:latest    restart: unless-stopped    command: server /data --console-address ":9001"    environment:      MINIO_ROOT_USER: ${MINIO_ROOT_USER:-pidiam-admin}      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-pidiam_dev_password}    volumes: [minio_data:/data]    ports: ["9000:9000", "9001:9001"]    networks: [pidiam-network]    healthcheck:      test: ["CMD", "mc", "ready", "local"]      interval: 15s; retries: 10; start_period: 15s  minio-init:    image: minio/mc:latest    depends_on: {minio: {condition: service_healthy}}    entrypoint: >      /bin/sh -c "      mc alias set pidiam http://minio:9000 ${MINIO_ROOT_USER:-pidiam-admin} ${MINIO_ROOT_PASSWORD:-pidiam_dev_password} &&      mc mb --ignore-existing pidiam/pids &&      mc mb --ignore-existing pidiam/models &&      mc mb --ignore-existing pidiam/exports &&      mc mb --ignore-existing pidiam/temp &&      echo 'MinIO buckets initialized.'"    networks: [pidiam-network]    restart: "no"  keycloak:    image: quay.io/keycloak/keycloak:23.0    restart: unless-stopped    command: start-dev    environment:      KC_DB: postgres      KC_DB_URL: jdbc:postgresql://postgres:5432/keycloak      KC_DB_USERNAME: ${POSTGRES_USER:-pidiam}      KC_DB_PASSWORD: ${POSTGRES_PASSWORD:-pidiam_dev_password}      KC_HOSTNAME: ${KEYCLOAK_HOSTNAME:-localhost}      KC_PROXY: edge; KC_HTTP_ENABLED: "true"; KC_HEALTH_ENABLED: "true"      KEYCLOAK_ADMIN: ${KEYCLOAK_ADMIN:-admin}      KEYCLOAK_ADMIN_PASSWORD: ${KEYCLOAK_ADMIN_PASSWORD:-pidiam_dev_password}    ports: ["8080:8080"]    depends_on: {postgres: {condition: service_healthy}}    networks: [pidiam-network]    healthcheck:      test: ["CMD", "bash", "-c", "exec 3<>/dev/tcp/localhost/8080 || exit 1"]      interval: 15s; timeout: 5s; retries: 20; start_period: 120s  api:    build: {context: ./backend}    restart: unless-stopped    environment:      ENVIRONMENT: development      DATABASE_URL: postgresql://${POSTGRES_USER:-pidiam}:${POSTGRES_PASSWORD:-pidiam_dev_password}@postgres:5432/${POSTGRES_DB:-pidiam}      NEO4J_URI: bolt://neo4j:7687      NEO4J_USER: neo4j      NEO4J_PASSWORD: ${NEO4J_PASSWORD:-pidiam_dev_password}      REDIS_URL: redis://redis:6379/0      MINIO_ENDPOINT: minio:9000      MINIO_ACCESS_KEY: ${MINIO_ROOT_USER:-pidiam-admin}      MINIO_SECRET_KEY: ${MINIO_ROOT_PASSWORD:-pidiam_dev_password}      KEYCLOAK_URL: http://keycloak:8080      KEYCLOAK_REALM: pidiam    ports: ["8000:8000"]    networks: [pidiam-network]    healthcheck:      test: ["CMD", "curl", "-f", "http://localhost:8000/health"]      interval: 15s; retries: 5; start_period: 15s  worker:    build: {context: ./backend}    restart: unless-stopped    command: >      sh -c "echo 'PIDIAM worker placeholder — real Celery command arrives with T-020' &&             tail -f /dev/null"    networks: [pidiam-network]  frontend:    build: {context: ./frontend}    restart: unless-stopped    networks: [pidiam-network]  nginx:    image: nginx:1.25-alpine    restart: unless-stopped    volumes: [./infrastructure/nginx/nginx.conf:/etc/nginx/nginx.conf:ro]    ports: ["${HTTP_PORT:-80}:80"]    depends_on: [api, frontend, keycloak]    networks: [pidiam-network]  prometheus:    image: prom/prometheus:v2.48.0    restart: unless-stopped    command: ['--config.file=/etc/prometheus/prometheus.yml', '--storage.tsdb.path=/prometheus']    volumes:      - ./infrastructure/prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro      - prometheus_data:/prometheus    ports: ["9090:9090"]    networks: [pidiam-network]  grafana:    image: grafana/grafana:10.3.0    restart: unless-stopped    environment:      GF_SECURITY_ADMIN_USER: ${GRAFANA_ADMIN_USER:-admin}      GF_SECURITY_ADMIN_PASSWORD: ${GRAFANA_ADMIN_PASSWORD:-pidiam_dev_password}      GF_USERS_ALLOW_SIGN_UP: "false"    volumes:      - grafana_data:/var/lib/grafana      - ./infrastructure/grafana/provisioning:/etc/grafana/provisioning:ro    ports: ["3000:3000"]    networks: [pidiam-network]    depends_on: [prometheus]
.env.example: POSTGRES_DB=pidiam, POSTGRES_USER=pidiam,POSTGRES_PASSWORD=pidiam_dev_password, POSTGRES_PORT=5432,NEO4J_PASSWORD=pidiam_dev_password, MINIO_ROOT_USER=pidiam-admin,MINIO_ROOT_PASSWORD=pidiam_dev_password, KEYCLOAK_ADMIN=admin,KEYCLOAK_ADMIN_PASSWORD=pidiam_dev_password, KEYCLOAK_HOSTNAME=localhost,GRAFANA_ADMIN_USER=admin, GRAFANA_ADMIN_PASSWORD=pidiam_dev_password,HTTP_PORT=80. Header comment: dev-only defaults, generate secrets viaopenssl rand -base64 24 for shared deploys, never commit .env.

.gitignore: .env, __pycache__/, *.py[cod], *.egg-info/,.venv/, .pytest_cache/, .mypy_cache/, .ruff_cache/, .coverage,htmlcov/, node_modules/, dist/, .vscode/, .idea/, *.swp,.DS_Store, Thumbs.db, *.log, data/.

infrastructure/docker/init.sql:

CREATE DATABASE keycloak;CREATE EXTENSION IF NOT EXISTS postgis;
infrastructure/nginx/nginx.conf: worker_processes auto; events{worker_connections 1024}; http block: mime types, sendfile, keepalive 65,client_max_body_size 50m, gzip (text/css/json/js/svg, min 1024),limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s.Upstreams: api_upstream{server api:8000}, frontend_upstream{server frontend:80},keycloak_upstream{server keycloak:8080}. server on :80 with securityheaders (X-Frame-Options SAMEORIGIN, X-Content-Type-Options nosniff,Referrer-Policy strict-origin-when-cross-origin). Locations:

/api/ → proxy api_upstream, rate-limited (burst 20 nodelay),X-Forwarded headers, read/send timeout 300s
= /health → proxy api_upstream/health
/ws/ → proxy api_upstream WITH Upgrade/Connection "upgrade" headers(WebSocket), timeouts 3600s
/auth/ → proxy keycloak_upstream/ (strip prefix), forwarded headers
= /metrics → proxy api_upstream/metrics
/ → proxy frontend_upstream with forwarded headers
infrastructure/prometheus/prometheus.yml: global scrape/eval 15s;jobs: prometheus→localhost:9090, pidiam-api→api:8000 path /metrics.

infrastructure/grafana/provisioning/datasources/prometheus.yml:datasource name Prometheus, type prometheus, url http://prometheus:9090,isDefault true, editable false.

backend/Dockerfile: FROM python:3.11-slim; ENVPYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1; WORKDIR/app; apt-get install curl (no-install-recommends, clean lists); COPYrequirements.txt; pip install; COPY app/ ./app/; EXPOSE 8000;HEALTHCHECK curl /health; CMD uvicorn app.main:app --host 0.0.0.0--port 8000.

backend/requirements.txt:

fastapi==0.109.0uvicorn[standard]==0.25.0prometheus-fastapi-instrumentator==6.1.0
backend/app/__init__.py: empty. backend/app/main.py: FastAPIapp "PIDIAM API" v0.1.0, Instrumentator().instrument(app).expose(app),GET /health → {"status":"ok","service":"pidiam-api","version":"0.1.0"},GET /api/v1/health → {"status":"ok","service":"pidiam-api"}.

frontend/Dockerfile: FROM nginx:1.25-alpine; COPY public//usr/share/nginx/html/; EXPOSE 80.

frontend/public/index.html: minimal styled page: "PIDIAM — P&IDDigitalization & Animated Learning Platform", "Frontend placeholder —real React app built later", link to /api/v1/health.

6-Verify: cp .env.example .env; docker compose config --quiet;docker compose build; docker compose up -d; poll docker compose psuntil healthy (postgres ~30s, neo4j ~90s, keycloak 1–3 min first boot);curl localhost/health, curl localhost/api/v1/health,curl localhost:8000/health, curl localhost:8000/metrics,curl -I localhost/, curl -s -o /dev/null -w "%{http_code}" localhost:8080/→ 200/302; docker compose exec postgres psql -U pidiam -d pidiam -c "SELECT postgis_version();"; docker compose logs minio-init | tail -5shows "MinIO buckets initialized."; Prometheus /targets shows pidiam-apiUP. Commit T-001. Update AGENT_PROGRESS.md.

═══════════════════════════════════════════════════════════════════

SECTION 7 — PHASE 0B: RECONSTRUCT T-002 (Dev tooling + tests)
═══════════════════════════════════════════════════════════════════

backend/requirements-dev.txt:

-r requirements.txtpytest==7.4.4pytest-cov==4.1.0httpx==0.26.0pre-commit==3.6.0black==23.12.1isort==5.13.2flake8==7.0.0mypy==1.8.0
backend/pyproject.toml: [project] pidiam-backend 0.1.0requires-python>=3.11; [tool.black] line-length 100 target py311;[tool.isort] profile black, line_length 100, known_first_party=["app"];[tool.mypy] python_version 3.11, ignore_missing_imports true,warn_redundant_casts, warn_unused_ignores; [tool.pytest.ini_options]testpaths ["tests"], pythonpath ["."], addopts "-v --tb=short".

backend/.flake8: max-line-length 100, extend-ignore E203,W503,exclude .venv,pycache,.git,htmlcov.

.pre-commit-config.yaml (EXACT — versions pinned; mypy hookfiles: ^backend/, args: [--config-file=backend/pyproject.toml],additional_dependencies: [fastapi==0.109.0, pydantic==2.5.3] — extendthis list per R6): pre-commit-hooks v4.5.0 (trailing-whitespace,end-of-file-fixer, check-yaml, check-toml, check-merge-conflict,check-added-large-files --maxkb=1024); black 23.12.1 ^backend/;isort 5.13.2 ^backend/; flake8 7.0.0 ^backend/ args [--config=backend/.flake8];mirrors-mypy v1.8.0 as above.

backend/tests/: __init__.py files; conftest.py with clientfixture (TestClient of app.main:app); unit/test_health.py with 4 tests:/health 200 + status ok + service pidiam-api; /health contains version;/api/v1/health 200 ok; unknown route 404.

.editorconfig: root; utf-8, lf, final newline, trim trailing ws;py indent 4 spaces; ts/js/json/yaml indent 2; Makefile tabs; ps1 indent 4

crlf.
setup_dev.ps1 (PowerShell, idempotent, params -SkipDocker-SkipTests): colored INFO/OK/WARN/FAIL helpers; check docker + docker compose version + git; find Python ≥3.11 among python/python3/py(py must pass py -3.11 --version); warn-only npm if nofrontend/package.json; copy .env.example→.env if absent; createbackend/.venv if missing; venv pip install both requirements; python -m pre_commit install; npm install only if package.json exists; run pytestunless -SkipTests; docker compose up -d --build unless -SkipDocker;wait for http://localhost:8000/health using curl.exe explicitly(alias hazard) up to 45×2s; print docker compose ps; summary withnext-step hints.

setup_dev.sh: bash twin: set -euo pipefail; same checks viacommand -v and python3 -c 'sys.version_info >= (3,11)'; same steps;health wait via curl loop.

tasks.ps1 (param Task + Rest): commands: help, setup, up, down,restart, ps/status, build, logs [service] (docker compose logs -f),reset (Read-Host confirm "yes" → docker compose down -v), test/test-backend (venv pytest --cov=app --cov-report=term-missing),test-frontend (no-op until package.json exists), lint (black --check,isort --check-only, flake8 --config=.flake8 — run from backend/), fmt(black + isort), hooks (pre_commit run --all-files), clean (removepycache/.pytest_cache/.mypy_cache/.coverage/htmlcov), venv (printactivation), health (curl.exe checks: 8000/health, /health, /api/v1/health, /, 8080/, 9090/-/healthy, 3000/api/health → OK/DOWN lines).Resolve venv python as backend\.venv\Scripts\python.exe on Windows,backend/.venv/bin/python otherwise.

Makefile (TAB-indented recipes): help, setup (bash setup_dev.sh),up, down, restart, ps, logs (SERVICE var), build, reset (read confirm),test/test-backend (cd backend && venv pytest --cov), test-frontend(guarded on package.json), lint, fmt, hooks, clean, venv, health (curlchecks). PYTHON := backend/.venv/bin/python.

README.md: project title, quick start (cp .env, compose up, ps),service URL table (app :80, Swagger :8000/docs, Keycloak :8080, Neo4j:7474, MinIO :9001, Grafana :3000, Prometheus :9090), developer workflowtable of tasks, reset warning.

7-Verify: run setup script; tests pass (4 passed); tasks/makelint clean; hooks run all-files (first run downloads envs; hooks mayauto-fix whitespace — commit fixes); health task shows 7 green lines.Commit T-002.

═══════════════════════════════════════════════════════════════════

SECTION 8 — REMAINING BUILD ORDER (spec per task)
═══════════════════════════════════════════════════════════════════

Format per task: Files / Build / Verify. All backend code: typehints, docstrings, unit tests. Apply R1–R15 throughout. Grep-replacenothing; extend, never break, contracts.

PHASE 0C — Core backend/frontend skeletons
T-010 Models + core. Files: app/core/config.py (pydantic-settingsSettings reading DATABASE_URL/REDIS_URL/MINIO_*/KEYCLOAK_* envs),app/core/database.py (engine, sessionmaker, get_db dependency,DeclarativeBase), app/models/*.py (User + Section 5 schema,SQLAlchemy 2.0 Mapped/mapped_column, UUID PKs, JSONB, relationships,back_populates, all indexes), app/schemas/*.py (Pydantic v2 mirrors +contracts.py from Section 4), alembic init + initial migration.Remember R6: append sqlalchemy/pydantic/alembic pins to mypyadditional_dependencies. Verify: alembic upgrade head on the runningpostgres; round-trip: create row → query → delete in a test.

T-011 pyDEXPI integration. Files: services/dexpi/converter.py(symbol→DEXPI classes via Section 4 mapping; sets attributes, UUIDs,positions, connections; validates), serializer.py (to/from XML+JSON),validator.py (topological rules: no isolated equipment, pumps havesuction+discharge, control valves have actuators, ISA tag format,safety-valve discharge; returns violations+severity+suggestion),graph.py (DEXPI→NetworkX MultiDiGraph; abstraction levels full/process/conceptual). Verify: unit tests with fixture DetectionResult →DEXPI → graph round-trip; validator catches seeded errors. If pyDEXPIunavailable → R9 shim.

T-013 MinIO service. services/storage/minio_client.py: put/get/presign for buckets pids/models/exports/temp; path conventionspids/{pid_id}/original.{ext}, pids/{pid_id}/processed.png,models/{pid_id}/dexpi.xml. Verify: integration test against runningMinIO.

T-020 FastAPI full skeleton. Replace placeholder main.py: includeapi/v1 router (empty sub-routers pre-created), CORS for localhost,structured JSON logging middleware, global exception handlers,Prometheus metrics, /health + /api/v1/health, startup event pingingDB/Redis. Real Celery: app/workers/celery_app.py (Redis broker,queues inference+general), replace worker placeholder command withcelery -A app.workers.celery_app worker -Q general -c 2 (GPU queueworker deferred to TRAINING). Add celery/redis libs to requirements +R6. Verify: /docs renders all routers; celery worker boots andresponds to a ping task; tests still green.

T-021 Frontend skeleton. Real React: package.json (React 18, TS5.3 strict, Vite 5, antd 5, react-router 6, @reduxjs/toolkit,zustand), vite.config.ts (proxy /api→localhost:8000), src layout perSection 3, App.tsx with router: /login /review /diagrams /scenarios/admin placeholders, RTK Query api slice, Zustand UI store, dark-modetoggle, common Layout component. Multi-stage Dockerfile (node:20 build→ nginx serve with SPA fallback try_files). Update docker-composefrontend build. Verify: npm run build clean; container serves app at:80; Vitest smoke tests.

T-022/T-023 Testing + OpenAPI. Vitest+RTL config with ≥70% target;Playwright e2e skeleton (login → health page). FastAPI: full responsemodels everywhere; pytest snapshot of openapi.json to catch breakingchanges. Verify: make test both sides; openapi snapshot test passes.

T-003 CI (last in phase — needs repo host decision). If GitHub:.github/workflows/ci.yml (jobs: backend [lint+test, coverage ≥80%],frontend [lint+test], build [docker build both], on PR+push main).If GitLab: equivalent .gitlab-ci.yml. Default: GitHub Actions.

PHASE 1 — Ingestion & Detection
T-101..104 Preprocessing. services/preprocessing/: load_image(PDF via PyMuPDF→300dpi raster, PNG/JPG/TIFF; multi-page list),deskew (Hough-dominant-angle rotate), denoise (bilateral),enhance (CLAHE), remove_borders, split_regions (drawing vs notes vstitle block), quality_check (0–1 score). Pipeline process() returnsProcessedImage dataclass. Target <5s A3. Verify: tests on syntheticfixtures (generate with OpenCV: draw skewed bordered sheet).

T-110..115 Symbol detection. backend/training/: data prep(download Kaggle p-id-symbols — TRAINING-DEFERRED actual download;scripts exist and are unit-tested with local fixture zips), augmentation(rotation ±5°, scale, noise, blur, contrast, cutout), syntheticgenerator (drawing2-style: compose random symbol sheets with YOLOlabels — implement generically), split creator, validator.services/detection/symbols/: TileBasedDetector per prompts —tile_image(1280, 25% overlap), detect_on_tiles (batch 4), merge(NMS across tiles, boundary handling), connection-point estimationper symbol type, postprocess. Model loading with fixture weights —TRAINING-DEFERRED: real yolov8l training; use tiny random-weightmodel + mock detections for tests. Verify: tile math unit tests(coverage, offsets); merge dedup tests; API returns DetectionResultconforming to contract on synthetic image.

T-120..123 OCR. PaddleOCR text regions (rotated text), recognizer,TextClassifier (regex: equipment [A-Z]-\d+[A-Z]?, line spec"\d+-\d+-[A-Z]+-...", instrument ISA pattern), TagParser (parsevariable/function/loop/parallel; validate vs symbol type),TextAssociator (nearest-symbol with type priors). Verify: tag parserunit tests (FT-101, LCV-205, P-101A); classifier table tests.

T-130..133 Lines. services/detection/lines/: remove_symbols(inpaint bboxes), Hough segments, classify_line_type (solid thick/dashed short/dashed long via morphological pattern along segment),junctions (T/cross/corner/merge), trace_connections (segment graph→ symbol-to-symbol paths), ConnectionResolver (engineering priors:pump discharge→pipe not instrument; signal lines→instruments),validate (isolated equipment, dead ends), infer_flow_direction(pump semantics propagate; loops marked). Verify: synthetic line-drawing fixtures with known topology; assertion of graph edges.

T-140..144 Review UI. React components under components/review/:ReviewCanvas (zoom/pan — react-zoom-pan-pinch; SVG overlay), overlaysfor symbols (color by type, confidence badges, verified/review/errorborders), lines (stroke pattern by type, direction arrows, junctiondots), text (boxes + association lines), CorrectionPanel (edit type/tag/direction, confirm/delete/flag, keyboard: Enter/Delete/Esc),Toolbar (confidence filter, bulk ops, undo/redo via history stack inZustand, autosave 30s), ReviewDashboard (queue, stats, time).Backend: PUT /api/v1/pids/{id}/detections consuming corrections,audit-log every mutation. Verify: component tests (RTL) + Playwrightflow: upload fixture image → correct one box → submit → API persists.

Pipeline task (Celery): workers/tasks.py process_pid: preprocess→ detect (symbols/text/lines) → merge → persist DetectionResult +progress events over WebSocket. TRAINING-DEFERRED real accuracy; usemock detector returning fixture detections so E2E flows work.

PHASE 2 — DEXPI & Graph
T-201..204: converter wired to DB components; DEXPI XML upload toMinIO + dexpi_models row; reverse importer; GraphLoader-styleNetworkX build (nodes=components w/ attributes; edges=connections w/type/line_spec/direction/path). T-210..213: abstraction levels;query API (connected components, path between tags, loops, subgraph)as service + routes; persistence to Neo4j (MERGE pattern, batch) andPostgres JSONB; Redis cache (TTL 1h). T-220..222: rule validator(from T-011) exposed as endpoint; report generator (violations JSON +human-readable). T-230..232: Cytoscape.js viewer (layouts: dagre/cose; click→details; explore neighbors; abstraction level switcher).Verify: fixture P&ID → DEXPI validates → graph queries return expectedsets; Neo4j round-trip equality; viewer renders 200-node graph <1s.

PHASE 3 — State & Flow
T-301..305 State inference. services/state_inference/: valveengine per contract (explicit NO/NC/FO/FC → type defaults: safetyclosed, manual open, check by flow, control by signal → graphconnectivity → confidence + reasoning chain); pump (both sides flow-connected, driver, standby detection); tank (net in/out trend, LTpresence); instrument states; store into component_states temporaltable. T-310..313: source/sink identification (pumps, vessels,atmosphere), NetworkX path enumeration (simple, parallel, loops),direction propagation, dead-leg marking. T-320..324 Solver:services/hydraulics/ — network builder from graph+states (PipeSegment/Pump/Valve dataclasses per contract equations), Hardy Cross iterator,pressure propagation from boundary, warnings (cavitation NPSH, reversethrough check, velocity >4 m/s, dead legs). Validation testsREQUIRED: (a) single pipe known ΔP; (b) two parallel pipes knownsplit; (c) simple loop; (d) pump-curve vs system-curve intersection —compute expected values by hand/formula in test comments; assert within1%. Solver <2s for 100 segments. T-330..333: AnimationDatagenerator (per-connection direction/speed normalized, component statesas keyframes, event triggers) + POST /flow/solve + /what-if endpoints.

PHASE 4 — Animation & Visualization
T-401..406 2D. SVG symbol library components (one file perSection-4 symbol; props position/rotation/scale/state/animated):pump=rotating impeller (CSS), valves=moving stem/flap by percentage,tank=animated fill height, exchanger arrows. AnimatedConnection:animated stroke-dashoffset + optional particles (SVG animateMotion),speed/color by flow (blue low→red high), thickness by diameter.Controls: play/pause, scrub, 0.5–4× speed, step, loop. InfoPanel onclick. requestAnimationFrame timeline; memoized symbols; 60fps with50+ components (assert via performance test). T-410..414 3D:Three.js scene builder (pipes as cylinders per path, instancedequipment meshes, valves with moving parts), particle flow (instancedpoints along paths, speed by flow), camera orbit/focus/follow-path,LOD. T-420..424 Scenarios: builder wizard (select P&ID → setinitial states interactively → timeline editor (drag events:ValveAction/PumpAction/ControllerAction/Alarm/Info/Quiz, durations,chapters) → objectives → preview), TraineeRunner (animated P&ID +events firing, quizzes, scoring, feedback), Zustand scenario store,backend scenario CRUD + run endpoints, JSON import/export, SCORM1.2 export (build imsmanifest.xml + zip). Verify: Playwright E2Ecreates a 3-event scenario, runs it, quiz scores; SCORM zip structurevalidated.

PHASE 5 — Integration & Enterprise
T-501..504 API completeness: every Section-contract routeimplemented (pids CRUD/upload/detections/dexpi/graph/export;components search/state/history; states recalc + overrides; flowsolve/what-if/segments/nodes; animation + WS subscribe; scenarios;analytics; webhooks register/test), pagination+filtering, ETag,rate-limit per user, OpenAPI complete, audit on all mutations.T-510..513 Auth: Keycloak realm export (roles admin/engineer/operator/trainee/auditor, clients frontend public + backend bearer,test users, brute-force protection, 8h sessions) + import to composestartup; FastAPI JWT validation dependency (python-jose or pyjwt —on-prem fine) + require_role decorator; frontend keycloak-js adapter,protected routes, token refresh; audit log wired to identity.T-520..523 Analytics: dashboards (digitization progress, learningstats, usage) from DB aggregates; CSV/PDF report export.T-530..533 External adapters: adapter pattern with config-drivenendpoints — SAP PM (OData), Maximo (REST), OSIsoft PI (PI Web API);each behind interface + mock implementation (no external system indev) + sync scheduler; WebSocket bridge for live tag values (mockgenerator for demo). TRAINING/ENV-DEFERRED: real credentials.

PHASE 6 — Test, Deploy, Docs
T-601..606: raise coverage to targets; Playwright E2E suites forthe 3 critical journeys (upload→review→approve→animate; scenariocreate→run→complete; component query); k6/locust perf: API p95 <500ms,solver <2s, 10 concurrent animation sessions; security pass (authzmatrix test per role; input fuzzing); WCAG 2.1 AA basics (keyboard navin review UI, aria labels). T-610..613 Deployment: productiondocker-compose (resource limits, JSON logs w/ rotation, no dev volumes,secrets via .env not defaults, restart policies), K8s manifests(namespace, deployments, statefulsets for DBs, ingress, HPA, PVCs,network policies), install.sh (prereq check → cert gen → env →migrations → bucket init → realm import → up → verify), upgrade.sh(backup→pull→migrate→rolling restart→verify→rollback), backup.sh(pg_dump + neo4j dump + minio sync → encrypted tar → retention 7d/4w/12m), restore.sh. T-620..624 Docs: INSTALLATION_GUIDE.md,OPERATIONS_RUNBOOK.md, user guides per role, API docs from OpenAPI,training materials, then a final full-repo hooks+tests+health run.

═══════════════════════════════════════════════════════════════════

SECTION 9 — API SURFACE (complete route table)
═══════════════════════════════════════════════════════════════════

Base /api/v1. Auth: Bearer JWT (Keycloak) except /health.

POST /pids (multipart) · GET /pids (page,filter) · GET/DELETE/pids/{id} · GET /pids/{id}/image · GET/PUT /pids/{id}/detections ·POST /pids/{id}/process · GET /pids/{id}/status · GET /pids/{id}/dexpi· GET /pids/{id}/graph?level= · GET /pids/{id}/export?format=
GET /pids/{id}/components · GET /components/{id} · GET/components/{id}/connections · GET /components/search?q= · GET/components/{id}/state · GET /components/{id}/history
GET /pids/{id}/states · POST /pids/{id}/states/recalculate · PUT/components/{id}/state (override) · DELETE override
GET /pids/{id}/flow · POST /pids/{id}/flow/solve · POST/pids/{id}/flow/what-if · GET segments · GET nodes
GET /pids/{id}/animation · POST /pids/{id}/animation/subscribe
Scenario CRUD: POST/GET /scenarios, GET/PUT/DELETE/scenarios/{id}, POST /scenarios/{id}/run, GET /scenarios/{id}/runs,POST /scenarios/{id}/export, POST /scenarios/import
GET /analytics/dashboard · /analytics/digitization · /analytics/learning · /analytics/usage
Webhooks: POST/GET /webhooks, DELETE /webhooks/{id}, POST/webhooks/{id}/test
WS /ws/pids/{id}/animation · WS /ws/pids/{id}/processing
═══════════════════════════════════════════════════════════════════

SECTION 10 — FINAL ACCEPTANCE (Definition of Done)
═══════════════════════════════════════════════════════════════════

docker compose up -d → all services healthy in ≤5 min.
All automated tests green: backend ≥80% cov, frontend ≥70%,3 Playwright E2E journeys pass.
Synthetic E2E: upload fixture P&ID image → pipeline completes →review → approve → valid DEXPI XML downloadable → graph queryable →states inferred → flow solved → animated view renders moving flow +valve positions → scenario runs with events + quiz.
Solver passes the 4 hand-validated hydraulic test cases (≤1% error).
RBAC: role matrix test passes for all 5 roles.
AGENT_PROGRESS.md lists every task ✓ with deviations; allTRAINING-DEFERRED items enumerated with their mock + what replacesthem (dataset download, YOLO training, real credentials).
README + deployment docs complete; reset/backup/restore scriptstested once.
═══════════════════════════════════════════════════════════════════

SECTION 11 — AGENT_PROGRESS.md TEMPLATE
═══════════════════════════════════════════════════════════════════

# PIDIAM Build Progress- Started: <date> | Agent: <name/version>- Phase: 0A | Current: T-001 | Completed: none## Task Log| Task | Status | Commit | Deviations / Decisions ||------|--------|--------|------------------------|## Blockers(none)## TRAINING-DEFERRED Register| Item | Mock in place | Replaced by |
═══════════════════════════════════════════════════════════════════