import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Code2, RefreshCw, Terminal, Trash2 } from "lucide-react";
import { api, isTauri } from "./lib/api";
import { Sidebar, type DesktopPlatform } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import { HomeView } from "./components/HomeView";
import { ProxiesView } from "./components/ProxiesView";
import { SubscriptionsView } from "./components/SubscriptionsView";
import { ConnectionsView } from "./components/ConnectionsView";
import { RulesView } from "./components/RulesView";
import { SettingsView } from "./components/SettingsView";
import { GroupModal } from "./components/GroupModal";
import { RuleModal } from "./components/RuleModal";
import { YamlEditorModal } from "./components/YamlEditorModal";
import { ImportLocalModal } from "./components/ImportLocalModal";
import {
  ConfirmDangerModal,
  ConfirmDeleteModal,
} from "./components/ConfirmModals";
import { Modal } from "./components/Modal";
import type {
  AppSettings,
  AppStateSnapshot,
  ConnectionItem,
  ConnectionsSnapshot,
  CustomProxyGroup,
  CustomRule,
  LogEntry,
  NavTab,
  ProxiesOverview,
  ProxyMode,
  RuleProviderItem,
  Subscription,
  SubscriptionYamlPayload,
  TrafficSnapshot,
} from "./types";

const EMPTY_PROXIES: ProxiesOverview = {
  groups: [],
  totalNodes: 0,
  providers: {},
};

const EMPTY_CONNECTIONS: ConnectionsSnapshot = {
  downloadTotal: 0,
  uploadTotal: 0,
  memory: 0,
  connections: [],
};

const PREVIEW_SEED_DOWN = [
  8_200_000, 10_400_000, 9_600_000, 12_800_000, 11_400_000, 14_200_000,
  12_100_000, 18_600_000, 21_400_000, 16_200_000, 13_800_000, 14_200_000,
];
const PREVIEW_SEED_UP = [
  920_000, 1_180_000, 980_000, 1_450_000, 1_320_000, 1_680_000, 1_240_000,
  2_100_000, 1_960_000, 1_540_000, 1_420_000, 1_600_000,
];
const ZERO_SERIES = Array(12).fill(0);

function detectPlatform(hint?: string): DesktopPlatform {
  if (hint === "macos" || hint === "windows" || hint === "linux") return hint;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("mac")) return "macos";
  if (ua.includes("win")) return "windows";
  return "linux";
}

function formatUptime(startedAt?: number | null): string {
  if (!startedAt) return "00:00:00";
  const sec = Math.max(0, Math.floor(Date.now() / 1000) - startedAt);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function App() {
  const [tab, setTab] = useState<NavTab>("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [proxies, setProxies] = useState<ProxiesOverview>(EMPTY_PROXIES);
  const [traffic, setTraffic] = useState<TrafficSnapshot>({ up: 0, down: 0 });
  const [downHistory, setDownHistory] = useState<number[]>(
    isTauri() ? ZERO_SERIES : PREVIEW_SEED_DOWN
  );
  const [upHistory, setUpHistory] = useState<number[]>(
    isTauri() ? ZERO_SERIES : PREVIEW_SEED_UP
  );
  const [connections, setConnections] =
    useState<ConnectionsSnapshot>(EMPTY_CONNECTIONS);
  const [closedHistory, setClosedHistory] = useState<ConnectionItem[]>([]);
  const prevConnsRef = useRef<Map<string, ConnectionItem>>(new Map());
  const [connPaused, setConnPaused] = useState(false);

  const [ruleProviders, setRuleProviders] = useState<RuleProviderItem[]>([]);
  const [updatingProvider, setUpdatingProvider] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [uptimeTick, setUptimeTick] = useState(0);

  // Loading states
  const [testingNodes, setTestingNodes] = useState<Set<string>>(() => new Set());
  const [groupTestProgress, setGroupTestProgress] = useState<
    Record<string, { done: number; total: number }>
  >({});
  const [testingAll, setTestingAll] = useState(false);
  const [refreshingSubs, setRefreshingSubs] = useState(false);
  const [busyTun, setBusyTun] = useState(false);

  const proxiesRef = useRef<ProxiesOverview>(proxies);
  proxiesRef.current = proxies;
  const testingNodeCountsRef = useRef<Map<string, number>>(new Map());
  const groupTestRunIdRef = useRef<Record<string, number>>({});

  // Modals
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CustomProxyGroup | null>(null);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CustomRule | null>(null);
  const [yamlModalOpen, setYamlModalOpen] = useState(false);
  const [yamlPayload, setYamlPayload] = useState<SubscriptionYamlPayload | null>(null);
  const [importLocalOpen, setImportLocalOpen] = useState(false);
  const [logsModalOpen, setLogsModalOpen] = useState(false);
  const [genYamlPreview, setGenYamlPreview] = useState<string | null>(null);

  const [deleteDialog, setDeleteDialog] = useState<{
    name: string;
    impact?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [dangerDialog, setDangerDialog] = useState<{
    title: string;
    description: string;
    hint?: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  const mergeConnections = useCallback((next: ConnectionsSnapshot) => {
    const nextIds = new Set(next.connections.map((c) => c.id));
    const newlyClosed: ConnectionItem[] = [];
    for (const [id, oldItem] of prevConnsRef.current.entries()) {
      if (!nextIds.has(id)) newlyClosed.push(oldItem);
    }
    if (newlyClosed.length > 0) {
      setClosedHistory((prev) => [...newlyClosed, ...prev].slice(0, 80));
    }
    const nextMap = new Map<string, ConnectionItem>();
    for (const c of next.connections) nextMap.set(c.id, c);
    prevConnsRef.current = nextMap;
    setConnections(next);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const snap = await api.getAppState();
      setState(snap);
      if (snap.core.running) {
        const [p, c, rp] = await Promise.all([
          api.getProxies(),
          api.getConnections(),
          api.getRuleProviders().catch(() => [] as RuleProviderItem[]),
        ]);
        setProxies(p);
        mergeConnections(c);
        setRuleProviders(rp);
      } else {
        setProxies(EMPTY_PROXIES);
      }
    } catch (err) {
      notify(String(err), true);
    }
  }, [notify, mergeConnections]);

  useEffect(() => {
    void loadAll();
    const timer = window.setTimeout(() => void loadAll(), 1400);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  useEffect(() => {
    const theme = state?.config.settings.theme || "light";
    document.documentElement.setAttribute("data-theme", theme);
  }, [state?.config.settings.theme]);

  useEffect(() => {
    const id = window.setInterval(() => setUptimeTick((v) => v + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Poll live traffic (30 samples x 2s = 60s window)
  useEffect(() => {
    if (!state?.core.running) {
      setTraffic({ up: 0, down: 0 });
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const t = await api.getTraffic();
        if (!cancelled) {
          setTraffic(t);
          setDownHistory((prev) => [...prev.slice(-29), t.down]);
          setUpHistory((prev) => [...prev.slice(-29), t.up]);
        }
      } catch {
        // ignore transient errors
      }
    };
    void poll();
    const id = window.setInterval(poll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [state?.core.running]);

  // Poll live connections
  useEffect(() => {
    if (!state?.core.running || connPaused) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const c = await api.getConnections();
        if (!cancelled) mergeConnections(c);
      } catch {
        // ignore
      }
    };
    void poll();
    const ms = tab === "connections" ? 1500 : 3500;
    const id = window.setInterval(poll, ms);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [state?.core.running, tab, connPaused, mergeConnections]);

  // Refresh rule providers when visiting Rules tab
  useEffect(() => {
    if (tab !== "rules" || !state?.core.running) return;
    api
      .getRuleProviders()
      .then(setRuleProviders)
      .catch(() => {});
  }, [tab, state?.core.running]);

  // Refresh logs when logs modal is open
  useEffect(() => {
    if (!logsModalOpen) return;
    let cancelled = false;
    const fetchLogs = async () => {
      try {
        const items = await api.getLogs();
        if (!cancelled) setLogs(items);
      } catch {
        // ignore
      }
    };
    void fetchLogs();
    const id = window.setInterval(fetchLogs, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [logsModalOpen]);

  // 3-OS frameless window actions
  const handleStartDrag = (e: React.MouseEvent) => {
    if (e.button !== 0 || !isTauri()) return;
    void getCurrentWindow().startDragging();
  };
  const handleMinimize = () => {
    if (isTauri()) void getCurrentWindow().minimize();
  };
  const handleToggleMaximize = () => {
    if (isTauri()) void getCurrentWindow().toggleMaximize();
  };
  const handleCloseWindow = () => {
    if (isTauri()) void getCurrentWindow().hide();
  };

  // Core & proxy actions
  const handleSetMode = async (mode: ProxyMode) => {
    try {
      const next = await api.setMode(mode);
      setState(next);
      if (next.core.running) setProxies(await api.getProxies());
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleToggleSystemProxy = async (enable: boolean) => {
    try {
      const next = await api.toggleSystemProxy(enable);
      setState(next);
      notify(enable ? "已开启系统代理" : "已关闭系统代理");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleToggleTun = async (enable: boolean) => {
    setBusyTun(true);
    try {
      const next = await api.toggleTun(enable);
      setState(next);
      notify(enable ? "TUN 模式已启用" : "TUN 模式已关闭");
    } catch (err) {
      notify(String(err), true);
    } finally {
      setBusyTun(false);
    }
  };

  const handleGrantTun = async () => {
    setBusyTun(true);
    try {
      const next = await api.grantTunPermission();
      setState(next);
      notify("已完成 TUN 一次授权（已配置免重复弹窗规则）");
    } catch (err) {
      notify(String(err), true);
    } finally {
      setBusyTun(false);
    }
  };

  const handleUpdateSettings = async (settings: AppSettings) => {
    try {
      const next = await api.updateSettings(settings);
      setState(next);
      if (next.core.running) {
        setProxies(await api.getProxies());
        setRuleProviders(await api.getRuleProviders().catch(() => []));
      }
      notify("设置已生效");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleToggleTheme = () => {
    if (!state) return;
    const nextTheme = state.config.settings.theme === "light" ? "dark" : "light";
    void handleUpdateSettings({ ...state.config.settings, theme: nextTheme });
  };

  const markNodesTesting = useCallback((names: string[], delta: 1 | -1) => {
    const counts = testingNodeCountsRef.current;
    for (const name of names) {
      const next = (counts.get(name) || 0) + delta;
      if (next <= 0) counts.delete(name);
      else counts.set(name, next);
    }
    setTestingNodes(new Set(counts.keys()));
  }, []);

  const patchNodeDelay = useCallback((nodeName: string, delay: number | null) => {
    setProxies((prev) => {
      let anyChanged = false;
      const groups = prev.groups.map((g) => {
        let groupChanged = false;
        const nodes = g.nodes.map((n) => {
          if (n.name !== nodeName) return n;
          groupChanged = true;
          return {
            ...n,
            delay,
            alive: delay !== null && delay > 0,
          };
        });
        if (!groupChanged) return g;
        anyChanged = true;
        return { ...g, nodes };
      });
      return anyChanged ? { ...prev, groups } : prev;
    });
  }, []);

  const isTestableNode = (name: string, nodeType: string) => {
    if (name === "DIRECT" || name === "REJECT" || name === "PASS" || name === "COMPATIBLE") {
      return false;
    }
    const lower = nodeType.toLowerCase();
    return !(
      lower === "direct" ||
      lower === "reject" ||
      lower === "rejectdrop" ||
      lower === "pass" ||
      lower === "passrule" ||
      lower === "compatible"
    );
  };

  const runStreamingDelayTest = useCallback(
    async (groupName: string, targetNames?: string[]) => {
      const group = proxiesRef.current.groups.find((g) => g.name === groupName);
      if (!group) return;

      const allowSet = targetNames ? new Set(targetNames) : null;
      const seen = new Set<string>();
      const queue: string[] = [];
      for (const n of group.nodes) {
        if (allowSet && !allowSet.has(n.name)) continue;
        if (!isTestableNode(n.name, n.nodeType)) continue;
        if (seen.has(n.name)) continue;
        seen.add(n.name);
        queue.push(n.name);
      }

      if (queue.length === 0) {
        notify("当前筛选条件下没有可测速节点");
        return;
      }

      const runId = (groupTestRunIdRef.current[groupName] || 0) + 1;
      groupTestRunIdRef.current[groupName] = runId;

      markNodesTesting(queue, 1);
      setGroupTestProgress((prev) => ({
        ...prev,
        [groupName]: { done: 0, total: queue.length },
      }));

      let cursor = 0;
      let done = 0;
      let okCount = 0;
      const pendingSet = new Set(queue);
      const concurrency = Math.min(10, queue.length);

      const worker = async () => {
        while (cursor < queue.length) {
          if (groupTestRunIdRef.current[groupName] !== runId) break;
          const nodeName = queue[cursor++];
          let delay: number | null = null;
          try {
            delay = await api.testProxyDelay(nodeName);
          } catch {
            delay = null;
          }
          pendingSet.delete(nodeName);
          markNodesTesting([nodeName], -1);
          patchNodeDelay(nodeName, delay);
          if (delay && delay > 0) okCount += 1;
          done += 1;
          if (groupTestRunIdRef.current[groupName] === runId) {
            setGroupTestProgress((prev) => ({
              ...prev,
              [groupName]: { done, total: queue.length },
            }));
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      } finally {
        if (pendingSet.size > 0) {
          markNodesTesting(Array.from(pendingSet), -1);
        }
        if (groupTestRunIdRef.current[groupName] === runId) {
          setGroupTestProgress((prev) => {
            const copy = { ...prev };
            delete copy[groupName];
            return copy;
          });
        }
      }

      if (groupTestRunIdRef.current[groupName] === runId) {
        if (testingNodeCountsRef.current.size === 0) {
          try {
            const fresh = await api.getProxies();
            if (testingNodeCountsRef.current.size === 0) {
              setProxies(fresh);
            }
          } catch {
            // Keep already-streamed per-node latencies
          }
        }
        notify(`${groupName} 测速完成（${okCount}/${queue.length} 可用）`);
      }
    },
    [markNodesTesting, patchNodeDelay, notify]
  );

  const handleDelayTestAll = async () => {
    const first = proxiesRef.current.groups[0];
    if (!first) {
      notify("请先导入并启用订阅后再测速");
      return;
    }
    setTestingAll(true);
    try {
      await runStreamingDelayTest(first.name);
    } catch (err) {
      notify(String(err), true);
    } finally {
      setTestingAll(false);
    }
  };

  const handleTestGroup = async (group: string, targetNames?: string[]) => {
    try {
      await runStreamingDelayTest(group, targetNames);
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleSelectProxy = async (group: string, name: string) => {
    try {
      await api.selectProxy(group, name);
      setProxies(await api.getProxies());
      notify(`已切换到 ${name}`);
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleTestSingle = async (name: string) => {
    markNodesTesting([name], 1);
    try {
      const delay = await api.testProxyDelay(name);
      patchNodeDelay(name, delay);
      notify(delay ? `${name}: ${delay} ms` : `${name}: 超时`, !delay);
    } catch (err) {
      patchNodeDelay(name, null);
      notify(String(err), true);
    } finally {
      markNodesTesting([name], -1);
    }
  };

  const handleReorderGroups = async (ids: string[]) => {
    try {
      const next = await api.reorderProxyGroups(ids);
      setState(next);
      if (next.core.running) setProxies(await api.getProxies());
      notify("代理分组顺序已更新");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleReorderSingleGroups = async (subId: string, names: string[]) => {
    try {
      const next = await api.reorderSingleSubGroups(subId, names);
      setState(next);
      if (next.core.running) setProxies(await api.getProxies());
      notify("代理分组顺序已更新");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleApplyBuiltinRuleset = async () => {
    try {
      const next = await api.applyBuiltinRuleset();
      setState(next);
      if (next.core.running) {
        setProxies(await api.getProxies());
        setRuleProviders(await api.getRuleProviders().catch(() => []));
      }
      notify("已应用客户端内置多合一策略组与 MetaCubeX 分流规则");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleUpdateRuleProvider = async (name: string) => {
    setUpdatingProvider(name);
    try {
      const next = await api.updateRuleProvider(name);
      setRuleProviders(next);
      notify(`规则集 ${name} 更新成功`);
    } catch (err) {
      notify(String(err), true);
    } finally {
      setUpdatingProvider(null);
    }
  };

  // Subscription actions
  const handleImportUrl = async (url: string) => {
    try {
      const next = await api.importUrlSubscription(url);
      setState(next);
      if (next.core.running) {
        await api.refreshProviders().catch(() => 0);
        setProxies(await api.getProxies());
      }
      notify("已导入订阅并重载内核");
    } catch (err) {
      notify(String(err), true);
    }
  };

  const handleRefreshAllSubs = async () => {
    setRefreshingSubs(true);
    try {
      const count = await api.refreshProviders();
      await loadAll();
      notify(`已刷新 ${count} 个订阅节点池`);
    } catch (err) {
      notify(String(err), true);
    } finally {
      setRefreshingSubs(false);
    }
  };

  const handleOpenEditYaml = async (sub: Subscription) => {
    try {
      const payload = await api.getSubscriptionYaml(sub.id);
      setYamlPayload(payload);
      setYamlModalOpen(true);
    } catch (err) {
      notify(String(err), true);
    }
  };

  if (!state) {
    return (
      <div
        style={{
          height: "100vh",
          display: "grid",
          placeItems: "center",
          color: "var(--text-sub)",
          fontSize: 13,
        }}
      >
        正在启动 Mihomo Meta Desktop...
      </div>
    );
  }

  const { settings, subscriptions, proxyGroups, rules } = state.config;
  const platform = detectPlatform(state.core.tunPermission.platform);

  const enabledSubs = subscriptions.filter((s) => s.enabled);
  const activeSingleSub =
    subscriptions.find((s) => s.id === settings.activeSingleSubId) ||
    enabledSubs[0] ||
    subscriptions[0];

  const subLabel =
    subscriptions.length === 0
      ? "未导入订阅"
      : settings.useClientRules
        ? enabledSubs.length > 1
          ? `多订阅合并 (${enabledSubs.length})`
          : enabledSubs[0]?.name || "未启用订阅"
        : activeSingleSub?.name || "单订阅模式";

  const subRightMeta =
    subscriptions.length === 0 ? "0 节点" : `${proxies.totalNodes} 节点`;
  const progressPct =
    subscriptions.length === 0
      ? 0
      : Math.min(100, Math.max(20, enabledSubs.length * 25));

  // Keep uptime ticking smoothly
  void uptimeTick;
  const uptimeText = formatUptime(state.core.startedAt);
  const footerRightText = settings.useClientRules ? "多合一" : "单订阅";

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={tab}
        onSelectTab={(nextTab) => {
          setTab(nextTab);
          setSearchQuery("");
        }}
        activeConnCount={connections.connections.length}
        subLabel={subLabel}
        subRightMeta={subRightMeta}
        progressPercent={progressPct}
        uptimeText={uptimeText}
        footerRightText={footerRightText}
        platform={platform}
        onMinimize={handleMinimize}
        onToggleMaximize={handleToggleMaximize}
        onClose={handleCloseWindow}
        onStartDrag={handleStartDrag}
      />

      <div className="main-col">
        <Titlebar
          activeTab={tab}
          running={state.core.running}
          version={state.core.version}
          memoryBytes={connections.memory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          testingDelay={testingAll}
          onRunDelayTest={() => void handleDelayTestAll()}
          theme={settings.theme}
          onToggleTheme={handleToggleTheme}
          platform={platform}
          onMinimize={handleMinimize}
          onToggleMaximize={handleToggleMaximize}
          onClose={handleCloseWindow}
          onStartDrag={handleStartDrag}
        />

        <main className="workspace">
          {tab === "home" && (
            <HomeView
              settings={settings}
              core={state.core}
              proxies={proxies}
              connections={connections}
              subscriptions={subscriptions}
              rules={rules}
              traffic={traffic}
              downHistory={downHistory}
              upHistory={upHistory}
              searchQuery={searchQuery}
              busyTun={busyTun}
              testingNodes={testingNodes}
              groupTestProgress={groupTestProgress}
              onSetMode={(m) => void handleSetMode(m)}
              onToggleSystemProxy={(e) => void handleToggleSystemProxy(e)}
              onToggleTun={(e) => void handleToggleTun(e)}
              onSelectProxy={(g, n) => void handleSelectProxy(g, n)}
              onTestSingle={(n) => void handleTestSingle(n)}
              onGoTab={(t) => setTab(t)}
            />
          )}

          {tab === "proxies" && (
            <ProxiesView
              proxies={proxies}
              subscriptions={subscriptions}
              customGroups={proxyGroups}
              rules={rules}
              useClientRules={settings.useClientRules}
              activeSingleSubId={settings.activeSingleSubId}
              searchQuery={searchQuery}
              testingNodes={testingNodes}
              groupTestProgress={groupTestProgress}
              onSelectProxy={(g, n) => void handleSelectProxy(g, n)}
              onTestGroup={(g, names) => void handleTestGroup(g, names)}
              onTestSingle={(n) => void handleTestSingle(n)}
              onReorderGroups={(ids) => void handleReorderGroups(ids)}
              onReorderSingleGroups={(sid, names) =>
                void handleReorderSingleGroups(sid, names)
              }
              onGoSubscriptions={() => setTab("subscriptions")}
            />
          )}

          {tab === "subscriptions" && (
            <SubscriptionsView
              subscriptions={subscriptions}
              providerCounts={proxies.providers}
              subscriptionInfos={proxies.subscriptionInfos}
              useClientRules={settings.useClientRules}
              activeSingleSubId={settings.activeSingleSubId}
              searchQuery={searchQuery}
              refreshing={refreshingSubs}
              onImportUrl={handleImportUrl}
              onOpenLocalImport={() => setImportLocalOpen(true)}
              onRefreshAll={() => void handleRefreshAllSubs()}
              onToggleMultiSub={(id, en) =>
                void api
                  .toggleSubscription(id, en)
                  .then(async (next) => {
                    setState(next);
                    if (next.core.running) setProxies(await api.getProxies());
                    notify(en ? "已启用订阅" : "已停用订阅");
                  })
                  .catch((err) => notify(String(err), true))
              }
              onActivateSingleSub={(id) =>
                void api
                  .activateSingleSubscription(id)
                  .then(async (next) => {
                    setState(next);
                    if (next.core.running) setProxies(await api.getProxies());
                    notify("已切换当前激活订阅");
                  })
                  .catch((err) => notify(String(err), true))
              }
              onEditYaml={(sub) => void handleOpenEditYaml(sub)}
              onRequestDelete={(sub) =>
                setDeleteDialog({
                  name: sub.name,
                  onConfirm: async () => {
                    const next = await api.deleteSubscription(sub.id);
                    setState(next);
                    if (next.core.running) setProxies(await api.getProxies());
                    notify(`已删除订阅 ${sub.name}`);
                  },
                })
              }
              onGoSettings={() => setTab("settings")}
            />
          )}

          {tab === "connections" && (
            <ConnectionsView
              snapshot={connections}
              closedConnections={closedHistory}
              traffic={traffic}
              paused={connPaused}
              searchQuery={searchQuery}
              onTogglePause={() => setConnPaused((v) => !v)}
              onCloseOne={(id) =>
                void api
                  .closeConnection(id)
                  .then(() => api.getConnections().then(mergeConnections))
                  .catch((err) => notify(String(err), true))
              }
              onRequestCloseAll={() =>
                setDangerDialog({
                  title: "确认断开全部活跃连接？",
                  description: `即将中断当前 ${connections.connections.length} 条活跃连接，正在进行中的下载或长连接将短暂重连。`,
                  hint: "提示：不会影响已保存的订阅、代理分组与自定义规则。",
                  confirmLabel: "确认断开",
                  onConfirm: async () => {
                    await api.closeAllConnections();
                    mergeConnections(await api.getConnections());
                    notify("已断开全部活跃连接");
                  },
                })
              }
            />
          )}

          {tab === "rules" && (
            <RulesView
              useClientRules={settings.useClientRules}
              subscriptions={subscriptions}
              activeSingleSubId={settings.activeSingleSubId}
              proxyGroups={proxyGroups}
              rules={rules}
              ruleProviders={ruleProviders}
              updatingProvider={updatingProvider}
              searchQuery={searchQuery}
              onGoSettings={() => setTab("settings")}
              onCreateGroup={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
              onEditGroup={(g) => {
                setEditingGroup(g);
                setGroupModalOpen(true);
              }}
              onReorderGroups={(ids) => void handleReorderGroups(ids)}
              onApplyBuiltinRuleset={() => void handleApplyBuiltinRuleset()}
              onUpdateRuleProvider={(name) => void handleUpdateRuleProvider(name)}
              onCreateRule={() => {
                setEditingRule(null);
                setRuleModalOpen(true);
              }}
              onEditRule={(r) => {
                setEditingRule(r);
                setRuleModalOpen(true);
              }}
              onToggleRule={(id, en) =>
                void api
                  .toggleRule(id, en)
                  .then((next) => {
                    setState(next);
                    notify(en ? "规则已启用" : "规则已停用");
                  })
                  .catch((err) => notify(String(err), true))
              }
            />
          )}

          {tab === "settings" && (
            <SettingsView
              settings={settings}
              core={state.core}
              busyTun={busyTun}
              onUpdateSettings={(next) => void handleUpdateSettings(next)}
              onToggleTun={(en) => void handleToggleTun(en)}
              onGrantTun={() => void handleGrantTun()}
              onOpenLogs={() => setLogsModalOpen(true)}
              onOpenConfigDir={() =>
                void api
                  .openConfigDir()
                  .then(() => notify("已打开配置目录"))
                  .catch((err) => notify(String(err), true))
              }
              onInspectGeneratedYaml={() =>
                void api
                  .getGeneratedYaml()
                  .then(setGenYamlPreview)
                  .catch((err) => notify(String(err), true))
              }
              onRequestRestartCore={() =>
                setDangerDialog({
                  title: "确认重启 Mihomo 内核？",
                  description: `执行后将重启本地 Mihomo 内核进程，并短暂中断当前 ${connections.connections.length} 条活跃连接。`,
                  hint: "提示：客户端会在 1-2 秒内自动恢复连接，不影响已保存的订阅与规则。",
                  confirmLabel: "确认重启",
                  onConfirm: async () => {
                    const next = await api.restartCore();
                    setState(next);
                    if (next.core.running) setProxies(await api.getProxies());
                    notify("Mihomo 内核已重启");
                  },
                })
              }
              onRequestClearCache={() =>
                setDangerDialog({
                  title: "确认清除缓存并重置连接？",
                  description: `执行后将清空本地 Fake-IP 映射与规则集缓存，并中断当前 ${connections.connections.length} 条活跃连接。`,
                  hint: "提示：客户端会在 1-2 秒内自动重建内核会话，不影响已保存的订阅与自定义规则。",
                  confirmLabel: "确认执行",
                  onConfirm: async () => {
                    const next = await api.clearCache();
                    setState(next);
                    if (next.core.running) setProxies(await api.getProxies());
                    notify("缓存已清理并重建内核会话");
                  },
                })
              }
            />
          )}
        </main>
      </div>

      {/* Modal 1: Create / Edit Proxy Group */}
      <GroupModal
        open={groupModalOpen}
        initial={editingGroup}
        subscriptions={subscriptions}
        providerCounts={proxies.providers}
        canDelete={proxyGroups.length > 1}
        onClose={() => setGroupModalOpen(false)}
        onSave={async (group) => {
          const next = await api.saveProxyGroup(group);
          setState(next);
          if (next.core.running) setProxies(await api.getProxies());
          notify(`代理分组 ${group.name} 已保存`);
        }}
        onRequestDelete={(g) =>
          setDeleteDialog({
            name: g.name,
            impact:
              "删除后不可恢复；引用该分组的分流规则将自动回落至主策略分组。",
            onConfirm: async () => {
              const next = await api.deleteProxyGroup(g.id);
              setState(next);
              if (next.core.running) setProxies(await api.getProxies());
              notify(`已删除代理分组 ${g.name}`);
            },
          })
        }
      />

      {/* Modal 2: Create / Edit Rule */}
      <RuleModal
        open={ruleModalOpen}
        initial={editingRule}
        proxyGroups={proxyGroups}
        onClose={() => setRuleModalOpen(false)}
        onSave={async (rule) => {
          const next = await api.saveRule(rule);
          setState(next);
          if (next.core.running) {
            setRuleProviders(await api.getRuleProviders().catch(() => []));
          }
          notify("分流规则已保存并生效");
        }}
        onRequestDelete={(r) =>
          setDeleteDialog({
            name: `${r.ruleType}, ${r.payload}`,
            impact: "删除后该条自定义分流规则立即失效，不可恢复。",
            onConfirm: async () => {
              const next = await api.deleteRule(r.id);
              setState(next);
              notify("分流规则已删除");
            },
          })
        }
      />

      {/* Modal 3: Edit Subscription & YAML */}
      <YamlEditorModal
        open={yamlModalOpen}
        payload={yamlPayload}
        onClose={() => setYamlModalOpen(false)}
        onSave={async (params) => {
          const next = await api.saveSubscriptionYaml(params);
          setState(next);
          if (next.core.running) setProxies(await api.getProxies());
          notify("YAML 配置已校验保存并重载内核");
        }}
      />

      {/* Modal 4: Import Local YAML */}
      <ImportLocalModal
        open={importLocalOpen}
        onClose={() => setImportLocalOpen(false)}
        onImport={async (params) => {
          const next = await api.saveUploadedSubscription(params);
          setState(next);
          if (next.core.running) setProxies(await api.getProxies());
          notify(`已导入本地配置 ${params.name}`);
        }}
      />

      {/* Modal 5: Clear Cache / Restart / Close All Confirm */}
      <ConfirmDangerModal
        open={Boolean(dangerDialog)}
        title={dangerDialog?.title || ""}
        description={dangerDialog?.description || ""}
        hint={dangerDialog?.hint}
        confirmLabel={dangerDialog?.confirmLabel}
        onClose={() => setDangerDialog(null)}
        onConfirm={() => {
          if (dangerDialog) {
            void dangerDialog
              .onConfirm()
              .catch((err) => notify(String(err), true));
          }
        }}
      />

      {/* Modal 6: Delete Confirm */}
      <ConfirmDeleteModal
        open={Boolean(deleteDialog)}
        targetName={deleteDialog?.name || ""}
        impactText={deleteDialog?.impact}
        onClose={() => setDeleteDialog(null)}
        onConfirm={() => {
          if (deleteDialog) {
            void deleteDialog
              .onConfirm()
              .catch((err) => notify(String(err), true));
          }
        }}
      />

      {/* Kernel Logs Viewer Modal */}
      <Modal
        open={logsModalOpen}
        title="Mihomo 内核运行日志"
        subtitle={state.core.configPath}
        icon={<Terminal size={16} />}
        size="wide"
        onClose={() => setLogsModalOpen(false)}
        leftFooter={
          <button
            type="button"
            className="btn btn-text-danger btn-sm"
            onClick={() =>
              void api.clearLogs().then(() => {
                setLogs([]);
                notify("运行日志已清空");
              })
            }
          >
            <Trash2 size={14} />
            <span>清空日志</span>
          </button>
        }
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void api.getLogs().then(setLogs)}
            >
              <RefreshCw size={14} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setLogsModalOpen(false)}
            >
              关闭
            </button>
          </>
        }
      >
        <div className="log-viewer selectable">
          {logs.length === 0 ? (
            <div style={{ color: "var(--text-muted)" }}>暂无内核日志输出</div>
          ) : (
            logs.map((entry, idx) => (
              <div key={`${entry.time}-${idx}`} style={{ display: "flex", gap: 10 }}>
                <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>
                  {entry.time}
                </span>
                <span
                  style={{
                    color:
                      entry.level === "error"
                        ? "var(--error)"
                        : entry.level === "warning"
                          ? "var(--warning)"
                          : "var(--text)",
                    wordBreak: "break-all",
                  }}
                >
                  {entry.message}
                </span>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Generated Effective Mihomo YAML Preview Modal */}
      <Modal
        open={genYamlPreview !== null}
        title="当前生效 Mihomo 配置 (config.yaml)"
        subtitle={state.core.configPath}
        icon={<Code2 size={16} />}
        size="wide"
        onClose={() => setGenYamlPreview(null)}
        footer={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setGenYamlPreview(null)}
          >
            关闭
          </button>
        }
      >
        <pre
          className="log-viewer selectable"
          style={{ margin: 0, whiteSpace: "pre-wrap", height: 340 }}
        >
          {genYamlPreview || ""}
        </pre>
      </Modal>

      {toast && (
        <div className={`toast ${toast.error ? "error" : ""}`}>{toast.msg}</div>
      )}
    </div>
  );
}
export default App;
