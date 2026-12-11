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

		return E('div', {
			'style': 'margin:-4px 0 0 0;padding:0;width:100%;'
		}, [
			E('iframe', {
				'src': embedUrl,
				'title': 'Mio Control Panel',
				'referrerpolicy': 'no-referrer',
				'allow': 'clipboard-write',
				'style': [
					'width:100%',
					'height:calc(100vh - 148px)',
					'min-height:520px',
					'border:1px solid rgba(148,163,184,0.22)',
					'border-radius:12px',
					'display:block',
					'background:transparent'
				].join(';')
			})
		]);
	}
});
