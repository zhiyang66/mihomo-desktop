'use strict';
'require view';
'require form';
'require uci';
'require rpc';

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

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('kaze'),
			callServiceList('kaze').catch(function() { return {}; })
		]);
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return uci.apply().catch(function(err) {
				if (String(err || '').indexOf('No data') === -1) throw err;
			});
		}).then(function() {
			var action = uci.get('kaze', 'main', 'enabled') === '1' ? 'restart' : 'stop';
			return callRcInit('kaze', action).catch(function() {});
		});
	},

	render: function(data) {
		var services = data[1] || {};
		var running = false;
		try {
			var instances = services.kaze && services.kaze.instances;
			if (instances) {
				running = Object.keys(instances).some(function(k) {
					return instances[k] && instances[k].running;
				});
			}
		} catch (e) {}

		var listen = uci.get('kaze', 'main', 'listen') || '0.0.0.0:9098';
		var port = extractPort(listen);
		var webUrl = 'http://' + formatHostForUrl(window.location.hostname) + ':' + port + '/';

		var m = new form.Map('kaze', _('Mio · OpenWrt 服务设置'),
			_('配置 Mio 路由端 Web 服务监听端口、访问密码、数据存储目录与 DNS 劫持端口。保存并应用后自动重载服务；如路由器同时安装有 OpenClash / PassWall，请先停用再开启 Mio 透明代理。'));

		var s = m.section(form.NamedSection, 'main', 'kaze', _('服务状态与基础设置'));
		s.anonymous = false;

		var statusRow = s.option(form.DummyValue, '_status', _('运行状态'));
		statusRow.cfgvalue = function() {
			var nodes = [
				E('span', {
					'style': running ? 'color:#16a34a;font-weight:600;' : 'color:#dc2626;font-weight:600;'
				}, running ? '● ' + _('运行中') : '○ ' + _('未运行'))
			];
			if (running) {
				nodes.push(' ');
				nodes.push(E('a', {
					'class': 'btn cbi-button cbi-button-apply',
					'style': 'margin-left:10px;',
					'target': '_blank',
					'rel': 'noopener noreferrer',
					'href': webUrl
				}, _('独立窗口打开') + ' (' + port + ')'));
			}
			return E('span', {}, nodes);
		};

		var o;
		o = s.option(form.Flag, 'enabled', _('启用 Mio 服务'));
		o.rmempty = false;

		o = s.option(form.Value, 'listen', _('Web 管理面板监听地址'),
			_('默认 0.0.0.0:9098，格式为 IP:端口（如 0.0.0.0:9098 或 [::]:9098）'));
		o.default = '0.0.0.0:9098';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			var v = String(value || '').trim();
			var mPort = v.match(/^(.+):(\d+)$/);
			if (!mPort) return _('请输入有效的 监听IP:端口，例如 0.0.0.0:9098');
			var p = parseInt(mPort[2], 10);
			if (!(p >= 1 && p <= 65535)) return _('端口必须在 1-65535 之间');
			return true;
		};

		o = s.option(form.Value, 'password', _('Web 面板访问密码'),
			_('留空表示局域网免密访问；建议在多设备环境设置访问密码'));
		o.password = true;
		o.rmempty = true;

		o = s.option(form.Value, 'data_dir', _('配置与内核存储目录'),
			_('Flash 空间较小的路由器可改为外接 U 盘路径或 /tmp/kaze'));
		o.default = '/etc/kaze';
		o.rmempty = false;

		o = s.option(form.Value, 'dns_listen', _('可选 DNS 监听地址'),
			_('留空默认使用 :1053 配合 fw4 接管局域网 DNS；如需自定义端口可填 0.0.0.0:1053'));
		o.placeholder = '0.0.0.0:1053';
		o.rmempty = true;

		return m.render();
	}
});
