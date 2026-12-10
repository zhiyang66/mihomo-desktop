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

function extractPort(listenAddr) {
	var parts = String(listenAddr || '0.0.0.0:9098').split(':');
	var port = parts[parts.length - 1];
	return /^\d+$/.test(port) ? port : '9098';
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('kaze'),
			callServiceList('kaze').catch(function() { return {}; })
		]);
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
		// kaze-openwrt serves plain HTTP on LAN; always use http:// even when LuCI uses luci-ssl HTTPS
		var webUrl = 'http://' + window.location.hostname + ':' + port + '/';

		var m = new form.Map('kaze', _('Mio · Mihomo 代理控制中心'),
			_('轻量级跨端 Mihomo 代理客户端的 OpenWrt 路由器服务端。支持多订阅合并、自动测速容灾、节点健康度雷达地图、内置 MetaCubeX 分流规则与 TUN 透明代理。'));

		var s = m.section(form.NamedSection, 'main', 'kaze', _('服务状态与基础设置'));
		s.anonymous = false;

		var statusRow = s.option(form.DummyValue, '_status', _('运行状态'));
		statusRow.rawhtml = true;
		statusRow.cfgvalue = function() {
			var badge = running
				? '<span style="color:#16a34a;font-weight:600;">● 运行中</span>'
				: '<span style="color:#dc2626;font-weight:600;">○ 未运行</span>';
			var btn = running
				? ' &nbsp;&nbsp;<a class="btn cbi-button cbi-button-apply" target="_blank" rel="noopener" href="' + webUrl + '">打开 Mio 控制面板 (' + port + ')</a>'
				: '';
			return badge + btn;
		};

		var o;
		o = s.option(form.Flag, 'enabled', _('启用 Mio 服务'));
		o.rmempty = false;

		o = s.option(form.Value, 'listen', _('Web 管理面板监听地址'),
			_('默认 0.0.0.0:9098，修改后保存应用自动重启服务'));
		o.default = '0.0.0.0:9098';
		o.rmempty = false;

		o = s.option(form.Value, 'password', _('Web 面板访问密码'),
			_('留空表示局域网免密访问；建议在多设备环境设置访问密码'));
		o.password = true;
		o.rmempty = true;

		o = s.option(form.Value, 'data_dir', _('配置与内核存储目录'),
			_('Flash 空间较小的路由器可改为外接 U 盘路径或 /tmp/kaze'));
		o.default = '/etc/kaze';
		o.rmempty = false;

		o = s.option(form.Value, 'dns_listen', _('可选 DNS 监听地址'),
			_('留空则仅启用 TUN DNS 劫持；如需配合 dnsmasq 转发可填 0.0.0.0:1053'));
		o.placeholder = '0.0.0.0:1053';
		o.rmempty = true;

		return m.render();
	}
});
