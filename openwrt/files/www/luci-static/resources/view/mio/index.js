'use strict';
'require view';
'require uci';
'require rpc';
'require ui';

var callServiceList = rpc.declare({
	object: 'service',
	method: 'list',
	params: ['name'],
	expect: { '': {} }
});

var callRcInit = rpc.declare({
	object: 'rc',
	method: 'init',
	params: ['name', 'action'],
	expect: { '': {} }
});

function extractPort(listenAddr) {
	var m = String(listenAddr || '0.0.0.0:9098').trim().match(/:(\d+)$/);
	if (m) {
		var p = parseInt(m[1], 10);
		if (p >= 1 && p <= 65535) return String(p);
	}
	return '9098';
}

function formatHostForUrl(hostname) {
	var host = String(hostname || '127.0.0.1').trim();
	if (host.indexOf(':') !== -1 && host.charAt(0) !== '[') {
		return '[' + host + ']';
	}
	return host;
}

function isServiceRunning(services) {
	try {
		var instances = services && services.kaze && services.kaze.instances;
		if (instances) {
			return Object.keys(instances).some(function(k) {
				return instances[k] && instances[k].running;
			});
		}
	} catch (e) {}
	return false;
}

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() {
		return Promise.all([
			uci.load('kaze'),
			callServiceList('kaze').catch(function() { return {}; })
		]);
	},

	render: function(data) {
		var running = isServiceRunning(data[1]);
		var listen = uci.get('kaze', 'main', 'listen') || '0.0.0.0:9098';
		var port = extractPort(listen);
		var host = formatHostForUrl(window.location.hostname);
		var baseUrl = 'http://' + host + ':' + port + '/';
		var embedUrl = baseUrl + '?embed=luci';
		var isHttps = window.location.protocol === 'https:';

		if (!running) {
			var startBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-apply',
				'click': function(ev) {
					var btn = ev.currentTarget;
					btn.disabled = true;
					btn.textContent = _('正在启动 Mio...');
					var enableStep = Promise.resolve();
					if (uci.get('kaze', 'main', 'enabled') !== '1') {
						uci.set('kaze', 'main', 'enabled', '1');
						enableStep = uci.save().then(function() {
							return uci.apply().catch(function(err) {
								if (String(err || '').indexOf('No data') === -1) throw err;
							});
						});
					}
					enableStep
						.then(function() { return callRcInit('kaze', 'start'); })
						.then(function() {
							window.setTimeout(function() { window.location.reload(); }, 1200);
						})
						.catch(function(err) {
							btn.disabled = false;
							btn.textContent = _('立即启动 Mio 服务');
							ui.addNotification(null, E('p', _('启动失败: ') + String(err)), 'error');
						});
				}
			}, _('立即启动 Mio 服务'));

			return E('div', { 'class': 'cbi-section', 'style': 'padding:28px 24px;border-radius:12px;' }, [
				E('h2', { 'style': 'margin:0 0 8px 0;' }, _('Mio 代理控制面板')),
				E('p', { 'style': 'color:#64748b;margin:0 0 18px 0;' },
					_('Mio 后台服务当前未运行。点击下方按钮一键启用并启动，或切换到「服务设置」调整监听端口与密码。')),
				E('div', { 'style': 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;' }, [
					startBtn,
					E('a', {
						'class': 'btn cbi-button',
						'href': L.url('admin', 'services', 'mio', 'service')
					}, _('前往服务设置'))
				])
			]);
		}

		if (isHttps) {
			return E('div', { 'class': 'cbi-section', 'style': 'padding:28px 24px;border-radius:12px;' }, [
				E('h2', { 'style': 'margin:0 0 8px 0;' }, _('Mio 代理控制面板')),
				E('p', { 'style': 'color:#64748b;margin:0 0 18px 0;' },
					_('当前 LuCI 正在通过 HTTPS 访问，浏览器出于安全策略会拦截内嵌 HTTP 面板。请点击下方按钮在新标签页中打开完整面板，或使用 HTTP 访问 LuCI 以启用直嵌视图。')),
				E('div', { 'style': 'display:flex;gap:10px;flex-wrap:wrap;align-items:center;' }, [
					E('a', {
						'class': 'btn cbi-button cbi-button-apply',
						'href': baseUrl,
						'target': '_blank',
						'rel': 'noopener noreferrer'
					}, _('在新标签页打开 Mio (' + port + ')')),
					E('a', {
						'class': 'btn cbi-button',
						'href': L.url('admin', 'services', 'mio', 'service')
					}, _('服务设置'))
				])
			]);
		}

		var expectedOrigin = ((port === '80') ? ('http://' + host) : ('http://' + host + ':' + port)).toLowerCase();

		var styleId = 'mio-luci-embed-style';
		var oldStyle = document.getElementById(styleId);
		if (oldStyle && oldStyle.parentNode) oldStyle.parentNode.removeChild(oldStyle);
		var styleEl = document.createElement('style');
		styleEl.id = styleId;
		styleEl.textContent = [
			'[data-mio-embed-host="1"] { max-width: none !important; }',
			'#view { width: 100% !important; max-width: none !important; padding-bottom: 0 !important; margin-bottom: 0 !important; }',
			'#maincontent { max-width: none !important; padding-bottom: 0 !important; margin-bottom: 0 !important; }',
			'footer, .footer, .luci-footer { display: none !important; }',
			'.mio-luci-wrap { position: relative; width: 100%; margin: 0; padding: 0; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06); background: transparent; }',
			'.mio-luci-wrap iframe { width: 100%; height: 100%; border: 0; display: block; background: transparent; }',
			'.mio-luci-wrap.mio-luci-fullscreen { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; margin: 0 !important; padding: 0 !important; border-radius: 0 !important; box-shadow: none !important; z-index: 2147483000 !important; }',
			'html.mio-luci-fs-lock, body.mio-luci-fs-lock { overflow: hidden !important; }',
			'[data-mio-fs-ancestor="1"] { transform: none !important; filter: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; contain: none !important; overflow: visible !important; z-index: auto !important; }'
		].join('\n');
		document.head.appendChild(styleEl);

		var frame = E('iframe', {
			'src': embedUrl,
			'title': 'Mio Control Panel',
			'referrerpolicy': 'no-referrer',
			'allow': 'clipboard-write; fullscreen',
			'allowfullscreen': 'true'
		});

		var wrap = E('div', {
			'class': 'mio-luci-wrap',
			'style': 'height:calc(100vh - 116px);min-height:480px;'
		}, [ frame ]);

		var isFullscreen = false;
		var fsAncestors = [];

		function markAncestorsForWidth() {
			var el = wrap.parentElement;
			var depth = 0;
			while (el && el !== document.body && el !== document.documentElement && depth < 8) {
				if (el.classList && el.classList.contains('main')) break;
				var hasSidebar = false;
				try {
					hasSidebar = !!(el.querySelector && (
						el.querySelector(':scope > .main-left') ||
						el.querySelector(':scope > aside')
					));
				} catch (e) {}
				if (hasSidebar) break;
				el.setAttribute('data-mio-embed-host', '1');
				el = el.parentElement;
				depth++;
			}
		}

		function fitHeight() {
			if (isFullscreen || !wrap.isConnected) return;
			var rect = wrap.getBoundingClientRect();
			var top = rect.top > 0 ? rect.top : 0;
			var avail = Math.floor(window.innerHeight - top - 8);
			wrap.style.height = (avail > 480 ? avail : 480) + 'px';
		}

		function setFullscreen(next) {
			var target = !!next;
			if (target === isFullscreen) return;
			isFullscreen = target;

			if (isFullscreen) {
				fsAncestors = [];
				var el = wrap.parentElement;
				while (el && el !== document.body && el !== document.documentElement) {
					el.setAttribute('data-mio-fs-ancestor', '1');
					fsAncestors.push(el);
					el = el.parentElement;
				}
				document.documentElement.classList.add('mio-luci-fs-lock');
				document.body.classList.add('mio-luci-fs-lock');
				wrap.classList.add('mio-luci-fullscreen');
				wrap.style.height = '100vh';
			} else {
				wrap.classList.remove('mio-luci-fullscreen');
				document.documentElement.classList.remove('mio-luci-fs-lock');
				document.body.classList.remove('mio-luci-fs-lock');
				for (var i = 0; i < fsAncestors.length; i++) {
					fsAncestors[i].removeAttribute('data-mio-fs-ancestor');
				}
				fsAncestors = [];
				fitHeight();
			}

			try {
				if (frame.contentWindow) {
					frame.contentWindow.postMessage({
						type: 'mio:fullscreen-state',
						fullscreen: isFullscreen,
						supported: true
					}, expectedOrigin);
				}
			} catch (e) {}
		}

		window.addEventListener('message', function(ev) {
			if (ev.source !== frame.contentWindow) return;
			if (String(ev.origin || '').toLowerCase() !== expectedOrigin) return;
			var msg = ev.data;
			if (!msg || typeof msg !== 'object') return;
			if (msg.type === 'mio:toggle-fullscreen') {
				setFullscreen(!isFullscreen);
			} else if (msg.type === 'mio:set-fullscreen') {
				setFullscreen(!!msg.fullscreen);
			} else if (msg.type === 'mio:query-fullscreen') {
				try {
					frame.contentWindow.postMessage({
						type: 'mio:fullscreen-state',
						fullscreen: isFullscreen,
						supported: true
					}, expectedOrigin);
				} catch (e) {}
			}
		});

		window.addEventListener('keydown', function(ev) {
			if (ev.key === 'Escape' && isFullscreen) {
				setFullscreen(false);
			}
		});

		window.addEventListener('resize', fitHeight);
		frame.addEventListener('load', fitHeight);

		window.requestAnimationFrame(function() {
			markAncestorsForWidth();
			fitHeight();
			if (typeof ResizeObserver === 'function' && wrap.parentElement) {
				try {
					var roRaf = 0;
					var ro = new ResizeObserver(function() {
						if (roRaf) return;
						roRaf = window.requestAnimationFrame(function() {
							roRaf = 0;
							fitHeight();
						});
					});
					ro.observe(wrap.parentElement);
				} catch (e) {}
			}
			window.setTimeout(fitHeight, 160);
			window.setTimeout(fitHeight, 500);
		});

		return wrap;
	}
});
