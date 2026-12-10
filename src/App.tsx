import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  initRuntime,
  isTauri,
  openwrtLogin,
  openwrtLogout,
  setUnauthorizedListener,
  UnauthorizedError,
} from "./lib/api";
import mioLogo from "./assets/mio-logo.png";
import { Sidebar, type DesktopPlatform } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import { HomeView } from "./components/HomeView";
import { ProxiesView } from "./components/ProxiesView";
import { NodeHealthView } from "./components/NodeHealthView";
import { SubscriptionsView } from "./components/SubscriptionsView";
import {
  ConnectionsView,
  type ClosedConnectionItem,
} from "./components/ConnectionsView";
import { RulesView } from "./components/RulesView";
import { SettingsView } from "./components/SettingsView";
import { GroupModal } from "./components/GroupModal";
import { RuleModal } from "./components/RuleModal";
import { YamlEditorModal } from "./components/YamlEditorModal";
import { ImportLocalModal } from "./components/ImportLocalModal";
import { UpdateModal } from "./components/UpdateModal";
import {
  ConfirmDangerModal,
  ConfirmDeleteModal,
} from "./components/ConfirmModals";
import { Modal } from "./components/Modal";
import type {
  AppSettings,
  AppStateSnapshot,
  AppUpdateInfo,
  ConnectionItem,
  ConnectionsSnapshot,
  CoreUpdateInfo,
  CustomProxyGroup,
  CustomRule,
  DownloadedUpdateResult,
  LogEntry,
  NavTab,
  ProxiesOverview,
  ProxyMode,
  RuleProviderItem,
  RuntimeMode,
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
const ZERO_SERIES = Array(30).fill(0);

function detectPlatform(hint?: string): DesktopPlatform {
  if (hint === "macos" || hint === "windows" || hint === "linux") return hint;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("mac")) return "macos";
  if (ua.includes("win")) return "windows";
  return "linux";
}

export function App() {
  const [runtimeReady, setRuntimeReady] = useState(isTauri());
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(
    isTauri() ? "desktop" : "preview"
  );
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [tab, setTab] = useState<NavTab>("home");
  const [searchQuery, setSearchQuery] = useState("");
  const [state, setState] = useState<AppStateSnapshot | null>(null);
  const [proxies, setProxies] = useState<ProxiesOverview>(EMPTY_PROXIES);
  const [traffic, setTraffic] = useState<TrafficSnapshot>({ up: 0, down: 0 });
  const [downHistory, setDownHistory] = useState<number[]>(ZERO_SERIES);
  const [upHistory, setUpHistory] = useState<number[]>(ZERO_SERIES);
  const [connections, setConnections] =
    useState<ConnectionsSnapshot>(EMPTY_CONNECTIONS);
  const [closedHistory, setClosedHistory] = useState<ClosedConnectionItem[]>([]);
  const prevConnsRef = useRef<Map<string, ConnectionItem>>(new Map());
  const [connPaused, setConnPaused] = useState(false);

  const [ruleProviders, setRuleProviders] = useState<RuleProviderItem[]>([]);
  const [updatingProvider, setUpdatingProvider] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  // Loading states
  const [testingNodes, setTestingNodes] = useState<Set<string>>(() => new Set());
  const [groupTestProgress, setGroupTestProgress] = useState<
    Record<string, { done: number; total: number }>
  >({});
  const [healthTestProgress, setHealthTestProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const healthTestRunIdRef = useRef(0);
  const [testingAll, setTestingAll] = useState(false);
  const [refreshingSubs, setRefreshingSubs] = useState(false);
  const [refreshingSubId, setRefreshingSubId] = useState<string | null>(null);
  const [busyTun, setBusyTun] = useState(false);
  const [busyAutostart, setBusyAutostart] = useState(false);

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

  // App & Core Updater states
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [appUpdateError, setAppUpdateError] = useState<string | null>(null);
  const [coreUpdate, setCoreUpdate] = useState<CoreUpdateInfo | null>(null);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [downloadingAppUpdate, setDownloadingAppUpdate] = useState(false);
  const [installingAppUpdate, setInstallingAppUpdate] = useState(false);
  const [installAppError, setInstallAppError] = useState<string | null>(null);
  const [downloadedAppFile, setDownloadedAppFile] =
    useState<DownloadedUpdateResult | null>(null);
  const [checkingCoreUpdate, setCheckingCoreUpdate] = useState(false);
  const [upgradingCore, setUpgradingCore] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const [deleteDialog, setDeleteDialog] = useState<{
    name: string;
    impact?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [dangerDialog, setDangerDialog] = useState<{
    title: string;
    description: string;
    hint?: string;
    icon?: React.ReactNode;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const navigateTab = useCallback((nextTab: NavTab) => {
    setTab(nextTab);
    setSearchQuery("");
  }, []);

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(
      () => setToast(null),
      error ? 4500 : 3000
    );
  }, []);

  const connSeqRef = useRef(0);

  const mergeConnections = useCallback((next: ConnectionsSnapshot, seq?: number) => {
    if (seq !== undefined && seq < connSeqRef.current) return;
    if (seq !== undefined) connSeqRef.current = seq;
    const nextIds = new Set(next.connections.map((c) => c.id));
    const nowMs = Date.now();
    const newlyClosed: ClosedConnectionItem[] = [];
    for (const [id, oldItem] of prevConnsRef.current.entries()) {
      if (!nextIds.has(id)) newlyClosed.push({ ...oldItem, closedAt: nowMs });
    }
    if (newlyClosed.length > 0) {
      setClosedHistory((prev) => {
        const seen = new Set<string>();
        const merged: ClosedConnectionItem[] = [];
        for (const item of [...newlyClosed, ...prev]) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push(item);
          if (merged.length >= 80) break;
        }
        return merged;
      });
    }
    const nextMap = new Map<string, ConnectionItem>();
    for (const c of next.connections) nextMap.set(c.id, c);
    prevConnsRef.current = nextMap;
    setConnections(next);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const snap = await api.getAppState();
      setBootError(null);
      setState(snap);
      if (snap.core.running) {
        const seq = ++connSeqRef.current;
        const [p, c, rp] = await Promise.all([
          api.getProxies(),
          api.getConnections(),
          api.getRuleProviders().catch(() => [] as RuleProviderItem[]),
        ]);
        setProxies(p);
        mergeConnections(c, seq);
        setRuleProviders(rp);
      } else {
        const cachedProxies = await api.getProxies().catch(() => EMPTY_PROXIES);
        setProxies(cachedProxies);
        setConnections(EMPTY_CONNECTIONS);
        prevConnsRef.current = new Map();
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setAuthRequired(true);
        setAuthenticated(false);
        setState(null);
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setBootError(msg);
      notify(msg, true);
    }
  }, [notify, mergeConnections]);

  const resetSessionUiState = useCallback(() => {
    setLogsModalOpen(false);
    setGroupModalOpen(false);
    setRuleModalOpen(false);
    setYamlModalOpen(false);
    setImportLocalOpen(false);
    setUpdateModalOpen(false);
    setGenYamlPreview(null);
    setDeleteDialog(null);
    setDangerDialog(null);
    healthTestRunIdRef.current += 1;
    for (const key of Object.keys(groupTestRunIdRef.current)) {
      groupTestRunIdRef.current[key] += 1;
    }
    setHealthTestProgress(null);
    setGroupTestProgress({});
  }, []);

  useEffect(() => {
    setUnauthorizedListener(() => {
      setAuthRequired(true);
      setAuthenticated(false);
      setState(null);
      resetSessionUiState();
    });
    let cancelled = false;
    void initRuntime().then((rt) => {
      if (cancelled) return;
      setRuntimeMode(rt.runtime);
      setAuthRequired(rt.authRequired);
      setAuthenticated(rt.authenticated);
      if (rt.runtime === "preview") {
        setDownHistory(PREVIEW_SEED_DOWN);
        setUpHistory(PREVIEW_SEED_UP);
      }
      setRuntimeReady(true);
    });
    return () => {
      cancelled = true;
      setUnauthorizedListener(null);
    };
  }, [resetSessionUiState]);

  useEffect(() => {
    if (!runtimeReady || (runtimeMode === "openwrt" && authRequired && !authenticated)) {
      return;
    }
    void loadAll();
    const timer = window.setTimeout(() => void loadAll(), 1400);
    const silentUpdateTimer = window.setTimeout(() => {
      void api
        .checkAppUpdate()
        .then((info) => {
          if (info.hasUpdate) setAppUpdate(info);
        })
        .catch(() => {
          // Silent background check
        });
    }, 3800);
    let disposed = false;
    let unlistenTray: (() => void) | null = null;
    if (isTauri()) {
      void listen("tray-state-updated", () => {
        void loadAll();
      }).then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlistenTray = fn;
        }
      });
    }
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(silentUpdateTimer);
      if (unlistenTray) unlistenTray();
    };
  }, [runtimeReady, runtimeMode, authRequired, authenticated, loadAll]);

  useEffect(() => {
    const theme = state?.config.settings.theme || "light";
    document.documentElement.setAttribute("data-theme", theme);
  }, [state?.config.settings.theme]);

  // Keep polling during cold boot until core becomes ready or reports an error
  useEffect(() => {
    if (!state || state.core.running || state.core.lastError) return;
    const id = window.setInterval(() => {
      void loadAll();
    }, 1500);
    return () => window.clearInterval(id);
  }, [state, loadAll]);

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
      const seq = ++connSeqRef.current;
      try {
        const c = await api.getConnections();
        if (!cancelled) mergeConnections(c, seq);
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

  // Refresh logs when logs modal is open and session is authenticated
  useEffect(() => {
    if (!logsModalOpen || !authenticated || !state) return;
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
  }, [logsModalOpen, authenticated, state]);

  // 3-OS frameless window actions (never hijack clicks on buttons/inputs; handle double-click maximize cleanly)
  const handleStartDrag = (e: React.MouseEvent) => {
    if (e.button !== 0 || !isTauri()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, [role='button'], [role='switch']")) return;
    if (e.detail === 2) {
      void getCurrentWindow().toggleMaximize();
      return;
    }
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

  // Core & proxy actions (optimistic UI updates with isolated proxy refresh & safe rollback)
  const handleSetMode = async (mode: ProxyMode) => {
    const prevMode = state?.config.settings.mode;
    setState((prev) =>
      prev
        ? {
            ...prev,
            config: {
              ...prev.config,
              settings: { ...prev.config.settings, mode },
            },
          }
        : prev
    );
    let next: AppStateSnapshot;
    try {
      next = await api.setMode(mode);
      setState(next);
    } catch (err) {
      if (!(err instanceof UnauthorizedError) && prevMode) {
        setState((prev) =>
          prev
            ? {
                ...prev,
                config: {
                  ...prev.config,
                  settings: { ...prev.config.settings, mode: prevMode },
                },
              }
            : prev
        );
      }
      notify(String(err), true);
      return;
    }
    if (next.core.running) {
      api
        .getProxies()
        .then(setProxies)
        .catch(() => {});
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

  const handleToggleAutostart = async (enable: boolean) => {
    setBusyAutostart(true);
    try {
      const next = await api.toggleAutostart(enable);
      setState(next);
      notify(enable ? "已开启开机自动启动" : "已关闭开机自动启动");
    } catch (err) {
      notify(String(err), true);
    } finally {
      setBusyAutostart(false);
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
    void api
      .updateSettings({ ...state.config.settings, theme: nextTheme })
      .then((next) => setState(next))
      .catch((err) => notify(String(err), true));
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

  const handleTestAllHealth = useCallback(
    async (targetNames?: string[]) => {
      const metaTypes = new Set([
        "selector",
        "urltest",
        "fallback",
        "loadbalance",
        "relay",
        "direct",
        "reject",
        "rejectdrop",
        "pass",
        "passrule",
        "compatible",
      ]);
      const allowSet = targetNames && targetNames.length > 0 ? new Set(targetNames) : null;
      const seen = new Set<string>();
      const queue: string[] = [];
      for (const g of proxiesRef.current.groups) {
        for (const n of g.nodes) {
          if (allowSet && !allowSet.has(n.name)) continue;
          if (!isTestableNode(n.name, n.nodeType)) continue;
          if (metaTypes.has(n.nodeType.toLowerCase())) continue;
          if (seen.has(n.name)) continue;
          seen.add(n.name);
          queue.push(n.name);
        }
      }
      if (queue.length === 0) {
        notify("当前条件下没有可检测的物理节点");
        return;
      }

      const runId = ++healthTestRunIdRef.current;
      markNodesTesting(queue, 1);
      setHealthTestProgress({ done: 0, total: queue.length });

      let cursor = 0;
      let done = 0;
      let okCount = 0;
      const pendingSet = new Set(queue);
      const concurrency = Math.min(12, queue.length);

      const worker = async () => {
        while (cursor < queue.length) {
          if (healthTestRunIdRef.current !== runId) break;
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
          if (healthTestRunIdRef.current === runId) {
            setHealthTestProgress({ done, total: queue.length });
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      } finally {
        if (pendingSet.size > 0) {
          markNodesTesting(Array.from(pendingSet), -1);
        }
        if (healthTestRunIdRef.current === runId) {
          setHealthTestProgress(null);
        }
      }

      if (healthTestRunIdRef.current === runId) {
        if (testingNodeCountsRef.current.size === 0) {
          api
            .getProxies()
            .then((fresh) => {
              if (testingNodeCountsRef.current.size === 0) setProxies(fresh);
            })
            .catch(() => {});
        }
        notify(`节点健康检测完成（${okCount}/${queue.length} 可用）`);
      }
    },
    [markNodesTesting, patchNodeDelay, notify]
  );

  const handleSelectProxy = async (group: string, name: string) => {
    const prevGroup = proxiesRef.current.groups.find((g) => g.name === group);
    const prevNow = prevGroup?.now ?? null;
    const prevResolved = prevGroup?.resolvedNow ?? null;
    setProxies((prev) => ({
      ...prev,
      groups: prev.groups.map((g) => {
        if (g.name !== group) return g;
        const clicked = g.nodes.find((n) => n.name === name);
        return {
          ...g,
          now: name,
          resolvedNow: clicked?.resolvedNode || name,
        };
      }),
    }));
    try {
      await api.selectProxy(group, name);
      notify(`已切换到 ${name}`);
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setProxies((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.name === group ? { ...g, now: prevNow, resolvedNow: prevResolved } : g
          ),
        }));
      }
      notify(String(err), true);
      return;
    }
    api
      .getProxies()
      .then(setProxies)
      .catch(() => {});
  };

  const handleCopyText = async (text: string, label: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        notify(label);
        return true;
      }
    } catch {
      // Fall through to execCommand fallback (e.g. plain HTTP OpenWrt LAN)
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        notify(label);
        return true;
      }
    } catch {
      // ignore
    }
    notify("复制失败，请手动复制或检查浏览器剪贴板权限", true);
    return false;
  };

  const handleQuickCreateRule = (rawHost: string) => {
    const host = rawHost.trim().replace(/^\[|\]$/g, "");
    if (!host) return;
    const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    const defaultTarget = state?.config.settings.useClientRules
      ? state.config.proxyGroups[0]?.name || "DIRECT"
      : proxies.groups[0]?.name || "DIRECT";
    setEditingRule({
      id: "",
      ruleType: isIpv4 ? "IP-CIDR" : "DOMAIN",
      payload: isIpv4 ? `${host}/32` : host,
      action: defaultTarget,
      enabled: true,
      comment: "来自连接监控快速创建",
      noResolve: isIpv4,
    });
    setRuleModalOpen(true);
  };

  const handleTestSingle = async (name: string) => {
    let matchedType = "";
    for (const g of proxiesRef.current.groups) {
      const found = g.nodes.find((n) => n.name === name);
      if (found) {
        matchedType = found.nodeType;
        break;
      }
    }
    if (!isTestableNode(name, matchedType)) {
      notify(`${name} 为内置本地策略，无需测速`);
      return;
    }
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
  const handleImportUrl = async (url: string): Promise<boolean> => {
    try {
      const next = await api.importUrlSubscription(url);
      setState(next);
      if (next.core.running) {
        await api.refreshProviders().catch(() => 0);
        setProxies(await api.getProxies());
      }
      notify("已导入订阅并重载内核");
      return true;
    } catch (err) {
      notify(String(err), true);
      return false;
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

  const handleRefreshOneSub = async (id: string) => {
    setRefreshingSubId(id);
    try {
      const next = await api.refreshSubscription(id);
      setState(next);
      if (next.core.running) {
        setProxies(await api.getProxies());
      }
      notify("订阅已更新并重载节点");
    } catch (err) {
      notify(String(err), true);
    } finally {
      setRefreshingSubId(null);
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

  const handleCheckAppUpdate = async (openModal = true) => {
    setCheckingAppUpdate(true);
    setAppUpdateError(null);
    setInstallAppError(null);
    if (openModal) setUpdateModalOpen(true);
    try {
      const info = await api.checkAppUpdate();
      setAppUpdate(info);
      setDownloadedAppFile(null);
      notify(info.message);
    } catch (err) {
      const msg = String(err);
      setAppUpdateError(msg);
      notify(msg, true);
    } finally {
      setCheckingAppUpdate(false);
    }
  };

  const handleInstallDownloadedUpdate = async (filePath: string) => {
    setInstallingAppUpdate(true);
    setInstallAppError(null);
    try {
      const msg = await api.installAppUpdate(filePath);
      notify(msg);
    } catch (err) {
      const msg = String(err);
      setInstallAppError(msg);
      notify(msg, true);
    } finally {
      setInstallingAppUpdate(false);
    }
  };

  const handleDownloadAndInstallUpdate = async (downloadUrl: string, assetName: string) => {
    setDownloadingAppUpdate(true);
    setInstallAppError(null);
    let res: DownloadedUpdateResult;
    try {
      res = await api.downloadAppUpdate(downloadUrl, assetName);
      setDownloadedAppFile(res);
    } catch (err) {
      const msg = String(err);
      setInstallAppError(msg);
      notify(msg, true);
      setDownloadingAppUpdate(false);
      return;
    }
    setDownloadingAppUpdate(false);
    await handleInstallDownloadedUpdate(res.filePath);
  };

  const handleCheckCoreUpdate = async () => {
    setCheckingCoreUpdate(true);
    try {
      const info = await api.checkCoreUpdate();
      setCoreUpdate(info);
      notify(info.message);
    } catch (err) {
      notify(String(err), true);
    } finally {
      setCheckingCoreUpdate(false);
    }
  };

  const handleUpgradeCore = async () => {
    setUpgradingCore(true);
    try {
      const res = await api.upgradeMihomoCore();
      setState(res.snapshot);
      if (res.snapshot.core.running) {
        setProxies(await api.getProxies());
      }
      setCoreUpdate((prev) =>
        prev
          ? {
              ...prev,
              currentVersion: res.newVersion,
              latestVersion: res.newVersion,
              hasUpdate: false,
              message: `当前 Mihomo 内核 ${res.newVersion} 已是最新版本`,
            }
          : null
      );
      if (res.tunNeedsRegrant) {
        notify(
          `内核已升级至 ${res.newVersion}，新内核开启 TUN 需点击「一次授权」重新赋权`
        );
      } else {
        notify(`Mihomo 内核已升级至 ${res.newVersion} 并重启生效`);
      }
    } catch (err) {
      notify(String(err), true);
    } finally {
      setUpgradingCore(false);
    }
  };

  const handleOpenWrtLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginPassword.trim()) {
      setLoginError("请输入管理密码");
      return;
    }
    setLoggingIn(true);
    setLoginError(null);
    try {
      await openwrtLogin(loginPassword);
      setLoginPassword("");
      setAuthenticated(true);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleOpenWrtLogout = async () => {
    await openwrtLogout();
    resetSessionUiState();
    setState(null);
    setAuthenticated(false);
  };

  if (runtimeReady && runtimeMode === "openwrt" && authRequired && !authenticated) {
    return (
      <div className="openwrt-login-shell">
        <form className="card openwrt-login-card" onSubmit={(e) => void handleOpenWrtLogin(e)}>
          <div className="openwrt-login-head">
            <div className="openwrt-login-logo">
              <img src={mioLogo} alt="Mio" />
            </div>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "var(--text)" }}>
              Mio · OpenWrt
            </h1>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-sub)" }}>
              请输入路由器管理密码以访问代理控制面板
            </p>
          </div>
          {loginError && (
            <div className="form-error-banner" role="alert">
              {loginError}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label className="field-label" htmlFor="owrt-pass-input">
              访问密码
            </label>
            <input
              id="owrt-pass-input"
              type="password"
              autoFocus
              className="input"
              placeholder="输入管理密码..."
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={loggingIn}
            style={{ width: "100%", justifyContent: "center" }}
          >
            {loggingIn ? (
              <>
                <Loader2 size={15} className="is-spinning" />
                <span>验证中...</span>
              </>
            ) : (
              <>
                <Lock size={15} />
                <span>登录管理面板</span>
              </>
            )}
          </button>
        </form>
      </div>
    );
  }

  if (!runtimeReady || !state) {
    return (
      <div
        style={{
          height: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          color: "var(--text-sub)",
          fontSize: 13,
        }}
      >
        {bootError ? (
          <div
            className="card"
            style={{
              padding: "20px 24px",
              maxWidth: 400,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              textAlign: "center",
            }}
          >
            <div style={{ fontWeight: 600, color: "var(--error)" }}>连接服务失败</div>
            <div style={{ fontSize: 12.5, color: "var(--text-sub)", wordBreak: "break-word" }}>
              {bootError}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setBootError(null);
                void loadAll();
              }}
            >
              重新连接
            </button>
          </div>
        ) : (
          "正在启动 Mio..."
        )}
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
      : settings.useClientRules
        ? Math.round((enabledSubs.length / subscriptions.length) * 100)
        : activeSingleSub
          ? 100
          : 0;

  const footerRightText = settings.useClientRules ? "多合一" : "单订阅";
  const firstGroup = proxies.groups[0];
  const isMainGroupTesting =
    testingAll || Boolean(firstGroup && groupTestProgress[firstGroup.name]);

  const requestRestartCoreDialog = () =>
    setDangerDialog({
      title: "确认重启 Mihomo 内核？",
      description: `执行后将重启本地 Mihomo 内核进程，并短暂中断当前 ${connections.connections.length} 条活跃连接。`,
      hint: "提示：客户端会在 1-2 秒内自动恢复连接，不影响已保存的订阅与规则。",
      icon: <RefreshCw size={19} />,
      confirmLabel: "确认重启",
      onConfirm: async () => {
        const next = await api.restartCore();
        setState(next);
        if (next.core.running) setProxies(await api.getProxies());
        notify("Mihomo 内核已重启");
      },
    });

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={tab}
        onSelectTab={navigateTab}
        activeConnCount={connections.connections.length}
        hasAppUpdate={Boolean(appUpdate?.hasUpdate)}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
        subLabel={subLabel}
        subRightMeta={subRightMeta}
        progressPercent={progressPct}
        startedAt={state.core.startedAt}
        footerRightText={footerRightText}
        platform={platform}
        runtimeMode={runtimeMode}
        onMinimize={handleMinimize}
        onToggleMaximize={handleToggleMaximize}
        onClose={handleCloseWindow}
        onStartDrag={handleStartDrag}
      />

      <div className="main-col">
        <Titlebar
          activeTab={tab}
          running={state.core.running}
          hasBinary={Boolean(state.core.binaryPath)}
          lastError={state.core.lastError}
          version={state.core.version}
          memoryBytes={connections.memory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          testingDelay={isMainGroupTesting}
          canDelayTest={Boolean(firstGroup && firstGroup.nodes.length > 0)}
          onRunDelayTest={() => void handleDelayTestAll()}
          theme={settings.theme}
          onToggleTheme={handleToggleTheme}
          platform={platform}
          runtimeMode={runtimeMode}
          authRequired={authRequired}
          onLogout={() => void handleOpenWrtLogout()}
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
              runtimeMode={runtimeMode}
              upgradingCore={upgradingCore}
              testingNodes={testingNodes}
              groupTestProgress={groupTestProgress}
              onSetMode={(m) => void handleSetMode(m)}
              onToggleSystemProxy={(e) => void handleToggleSystemProxy(e)}
              onToggleTun={(e) => void handleToggleTun(e)}
              onSelectProxy={(g, n) => void handleSelectProxy(g, n)}
              onTestSingle={(n) => void handleTestSingle(n)}
              onOpenLogs={() => setLogsModalOpen(true)}
              onRequestRestartCore={requestRestartCoreDialog}
              onBootstrapCore={() => void handleUpgradeCore()}
              onCopyProxyCmd={() => {
                const port = settings.mixedPort;
                const host =
                  runtimeMode === "openwrt" && typeof window !== "undefined"
                    ? window.location.hostname || "127.0.0.1"
                    : "127.0.0.1";
                const cmd =
                  platform === "windows"
                    ? `$env:HTTP_PROXY="http://${host}:${port}"; $env:HTTPS_PROXY="http://${host}:${port}"`
                    : `export http_proxy=http://${host}:${port} https_proxy=http://${host}:${port} all_proxy=socks5://${host}:${port}`;
                return handleCopyText(cmd, "已复制终端代理环境变量命令");
              }}
              onGoTab={navigateTab}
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
              onGoSubscriptions={() => navigateTab("subscriptions")}
            />
          )}

          {tab === "health" && (
            <NodeHealthView
              proxies={proxies}
              subscriptions={subscriptions}
              running={state.core.running}
              searchQuery={searchQuery}
              testingNodes={testingNodes}
              healthTestProgress={healthTestProgress}
              onTestAllHealth={(names) => void handleTestAllHealth(names)}
              onTestSingle={(n) => void handleTestSingle(n)}
              onGoSubscriptions={() => navigateTab("subscriptions")}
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
              refreshingSubId={refreshingSubId}
              onImportUrl={handleImportUrl}
              onOpenLocalImport={() => setImportLocalOpen(true)}
              onRefreshAll={() => void handleRefreshAllSubs()}
              onRefreshOne={(id) => void handleRefreshOneSub(id)}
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
              onToggleClientRules={(en) =>
                void handleUpdateSettings({ ...settings, useClientRules: en })
              }
              onCopyUrl={(u, name) => {
                void handleCopyText(u, `已复制「${name}」订阅链接`);
              }}
              onGoSettings={() => navigateTab("settings")}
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
              onQuickCreateRule={handleQuickCreateRule}
              onRequestCloseAll={() =>
                setDangerDialog({
                  title: "确认断开全部活跃连接？",
                  description: `即将中断当前 ${connections.connections.length} 条活跃连接，正在进行中的下载或长连接将短暂重连。`,
                  hint: "提示：不会影响已保存的订阅、代理分组与自定义规则。",
                  icon: <X size={19} />,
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
              onGoSettings={() => navigateTab("settings")}
              onToggleClientRules={(en) =>
                void handleUpdateSettings({ ...settings, useClientRules: en })
              }
              onCreateGroup={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
              onEditGroup={(g) => {
                setEditingGroup(g);
                setGroupModalOpen(true);
              }}
              onReorderGroups={(ids) => void handleReorderGroups(ids)}
              onApplyBuiltinRuleset={() =>
                setDangerDialog({
                  title: "恢复推荐内置代理分组与规则？",
                  description:
                    "执行后将重置为客户端内置的 10 个策略分组与 MetaCubeX 规则集（保留你手动添加的非内置自定义规则）。",
                  hint: "注意：你此前自定义新增或修改过的代理分组将被重置为默认配置。",
                  icon: <RotateCcw size={19} />,
                  confirmLabel: "确认恢复",
                  onConfirm: async () => {
                    await handleApplyBuiltinRuleset();
                  },
                })
              }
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
              runtimeMode={runtimeMode}
              busyTun={busyTun}
              busyAutostart={busyAutostart}
              appUpdate={appUpdate}
              coreUpdate={coreUpdate}
              checkingAppUpdate={checkingAppUpdate}
              checkingCoreUpdate={checkingCoreUpdate}
              upgradingCore={upgradingCore}
              onUpdateSettings={(next) => void handleUpdateSettings(next)}
              onNotifyError={(msg) => notify(msg, true)}
              onToggleTun={(en) => void handleToggleTun(en)}
              onToggleAutostart={(en) => void handleToggleAutostart(en)}
              onGrantTun={() => void handleGrantTun()}
              onCheckAppUpdate={() => void handleCheckAppUpdate(true)}
              onOpenUpdateModal={() => setUpdateModalOpen(true)}
              onCheckCoreUpdate={() => void handleCheckCoreUpdate()}
              onUpgradeCore={() => void handleUpgradeCore()}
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
              onRequestRestartCore={requestRestartCoreDialog}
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

      {/* Modal 4: Client Version & Release Update */}
      <UpdateModal
        open={updateModalOpen}
        runtimeMode={runtimeMode}
        info={appUpdate}
        checkError={appUpdateError}
        installError={installAppError}
        checking={checkingAppUpdate}
        downloading={downloadingAppUpdate}
        installing={installingAppUpdate}
        downloaded={downloadedAppFile}
        onClose={() => setUpdateModalOpen(false)}
        onRecheck={() => void handleCheckAppUpdate(true)}
        onDownloadAndInstall={(u, n) => void handleDownloadAndInstallUpdate(u, n)}
        onInstallDownloaded={(fp) => void handleInstallDownloadedUpdate(fp)}
        onOpenExternal={(target) =>
          void api
            .openExternalUrl(target)
            .catch((err) => notify(String(err), true))
        }
        onOpenFolder={(fp) =>
          void api
            .openDownloadedFolder(fp)
            .catch((err) => notify(String(err), true))
        }
      />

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
        allowRuleSet={settings.useClientRules}
        extraTargetNames={
          settings.useClientRules
            ? undefined
            : proxies.groups.map((g) => g.name)
        }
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
        icon={dangerDialog?.icon}
        confirmLabel={dangerDialog?.confirmLabel}
        onClose={() => setDangerDialog(null)}
        onConfirm={async () => {
          if (dangerDialog) {
            try {
              await dangerDialog.onConfirm();
            } catch (err) {
              notify(String(err), true);
            }
          }
        }}
      />

      {/* Modal 6: Delete Confirm */}
      <ConfirmDeleteModal
        open={Boolean(deleteDialog)}
        targetName={deleteDialog?.name || ""}
        impactText={deleteDialog?.impact}
        onClose={() => setDeleteDialog(null)}
        onConfirm={async () => {
          if (deleteDialog) {
            try {
              await deleteDialog.onConfirm();
            } catch (err) {
              notify(String(err), true);
            }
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
              void api
                .clearLogs()
                .then(() => {
                  setLogs([]);
                  notify("运行日志已清空");
                })
                .catch((err) => notify(String(err), true))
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
              onClick={() =>
                void api
                  .getLogs()
                  .then(setLogs)
                  .catch((err) => notify(String(err), true))
              }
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
                        : entry.level === "warning" || entry.level === "warn"
                          ? "var(--warning-fg)"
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
        <div
          role={toast.error ? "alert" : "status"}
          className={`toast ${toast.error ? "error" : ""}`}
          onClick={() => setToast(null)}
          title="点击关闭提示"
        >
          {toast.error ? (
            <AlertCircle size={15} className="toast-icon" />
          ) : (
            <CheckCircle2 size={15} className="toast-icon" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
export default App;
