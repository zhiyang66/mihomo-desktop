export type ProxyMode = "rule" | "global" | "direct";
export type ThemeMode = "light" | "dark";
export type RuntimeMode = "desktop" | "openwrt" | "preview";
export type NavTab =
  | "home"
  | "proxies"
  | "health"
  | "subscriptions"
  | "connections"
  | "rules"
  | "settings";

export interface RuntimeInfo {
  runtime: RuntimeMode;
  version: string;
  arch: string;
  authRequired: boolean;
  authenticated: boolean;
  hasCore: boolean;
  tunReady: boolean;
}

export interface AppSettings {
  mixedPort: number;
  controllerPort: number;
  controllerSecret: string;
  mode: ProxyMode;
  allowLan: boolean;
  ipv6: boolean;
  enableTun: boolean;
  systemProxy: boolean;
  autoStartCore: boolean;
  launchAtLogin?: boolean;
  autoCloseConnections?: boolean;
  testUrl: string;
  theme: ThemeMode;
  bypassDomains: string[];
  useClientRules: boolean;
  activeSingleSubId?: string | null;
  logLevel: "info" | "warning" | "error" | "debug";
  tunStack: "mixed" | "system" | "gvisor";
  dnsFakeIp: boolean;
  singleSubGroupOrders?: Record<string, string[]>;
}

export interface Subscription {
  id: string;
  name: string;
  kind: "http" | "file";
  url: string;
  role: "primary" | "backup";
  enabled: boolean;
  interval: number;
  prefix: string;
  updatedAt?: string | null;
  trafficInfo?: SubscriptionTrafficInfo | null;
}

export interface CustomProxyGroup {
  id: string;
  name: string;
  groupType: "select" | "url-test" | "fallback" | "load-balance";
  testUrl: string;
  interval: number;
  subscriptionIds: string[];
  filter: string;
  comment: string;
}

export interface CustomRule {
  id: string;
  ruleType:
    | "RULE-SET"
    | "DOMAIN-SUFFIX"
    | "DOMAIN-KEYWORD"
    | "DOMAIN"
    | "GEOSITE"
    | "GEOIP"
    | "IP-CIDR"
    | "PROCESS-NAME";
  payload: string;
  action: string;
  enabled: boolean;
  comment: string;
  noResolve: boolean;
}

export interface AppConfig {
  settings: AppSettings;
  subscriptions: Subscription[];
  proxyGroups: CustomProxyGroup[];
  rules: CustomRule[];
}

export interface TunPermissionInfo {
  ready: boolean;
  platform: string;
  message: string;
  hintCommand?: string | null;
}

export interface CoreStatus {
  running: boolean;
  version?: string | null;
  appVersion?: string;
  binaryPath?: string | null;
  configPath: string;
  dataDir: string;
  pid?: number | null;
  startedAt?: number | null;
  lastError?: string | null;
  tunPermission: TunPermissionInfo;
}

export interface AppStateSnapshot {
  config: AppConfig;
  core: CoreStatus;
}

export interface LogEntry {
  time: string;
  level: string;
  message: string;
}

export interface ProxyNodeItem {
  name: string;
  nodeType: string;
  delay?: number | null;
  alive: boolean;
  subscriptionId?: string | null;
  subscriptionName?: string | null;
  resolvedNode?: string | null;
}

export interface ProxyGroupItem {
  name: string;
  groupType: string;
  now?: string | null;
  resolvedNow?: string | null;
  nodes: ProxyNodeItem[];
}

export interface SubscriptionTrafficInfo {
  upload: number;
  download: number;
  total: number;
  expire: number;
  remainingBytes?: number | null;
  source?: string | null;
}

export interface ProxiesOverview {
  groups: ProxyGroupItem[];
  totalNodes: number;
  providers: Record<string, number>;
  subscriptionInfos?: Record<string, SubscriptionTrafficInfo>;
}

export interface TrafficSnapshot {
  up: number;
  down: number;
}

export interface ConnectionItem {
  id: string;
  host: string;
  dstPort: string;
  network: string;
  connType: string;
  process: string;
  rule: string;
  rulePayload: string;
  chains: string[];
  upload: number;
  download: number;
  start: string;
}

export interface ConnectionsSnapshot {
  downloadTotal: number;
  uploadTotal: number;
  memory: number;
  connections: ConnectionItem[];
}

export interface SubscriptionYamlPayload {
  subscription: Subscription;
  filePath: string;
  content: string;
  sizeBytes: number;
}

export interface InspectedSubscriptionGroup {
  name: string;
  groupType: string;
  count: number;
}

export interface InspectedSubscriptionRule {
  ruleType: string;
  payload: string;
  target: string;
}

export interface SubscriptionInspection {
  groups: InspectedSubscriptionGroup[];
  rules: InspectedSubscriptionRule[];
  totalRules: number;
}

export interface RuleProviderItem {
  name: string;
  behavior: string;
  ruleCount: number;
  updatedAt?: string | null;
  vehicleType: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt?: string | null;
  htmlUrl: string;
  assetName?: string | null;
  assetSize?: number | null;
  downloadUrl?: string | null;
  repoUrl: string;
  message: string;
}

export interface CoreUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  publishedAt?: string | null;
  htmlUrl: string;
  assetName?: string | null;
  assetSize?: number | null;
  downloadUrl?: string | null;
  target: string;
  message: string;
}

export interface DownloadedUpdateResult {
  filePath: string;
  sizeBytes: number;
}

export interface CoreUpgradeResult {
  snapshot: AppStateSnapshot;
  newVersion: string;
  tunNeedsRegrant: boolean;
}
