'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';
'require poll';

var callGetStatus = rpc.declare({
	object: 'luci.cfip',
	method: 'get_status',
	expect: {}
});

var callGetResults = rpc.declare({
	object: 'luci.cfip',
	method: 'get_results',
	expect: {}
});

var callGetLog = rpc.declare({
	object: 'luci.cfip',
	method: 'get_log',
	expect: {}
});

var callRunNow = rpc.declare({
	object: 'luci.cfip',
	method: 'run_now',
	expect: {}
});

var callStopNow = rpc.declare({
	object: 'luci.cfip',
	method: 'stop_now',
	expect: {}
});

var callSyncGithub = rpc.declare({
	object: 'luci.cfip',
	method: 'sync_github',
	expect: {}
});

var callDownloadCfst = rpc.declare({
	object: 'luci.cfip',
	method: 'download_cfst',
	params: ['arch'],
	expect: {}
});

var callClearLog = rpc.declare({
	object: 'luci.cfip',
	method: 'clear_log',
	expect: {}
});

var WORKER_CODE = [
	"// Cloudflare Workers 测速端点（免改代码版：所有设定皆透过 Worker 环境变数注入）",
	"// 必填环境变数 (Settings -> Variables and Secrets):",
	"//   SECRET_PATH  : 专属私密路径（例如 /cfip-speed-9a7c2e1b）",
	"// 选填环境变数:",
	"//   DEFAULT_MB   : 预设测速档案大小 MiB（预设 200）",
	"//   MAX_MB       : ?bytes= 参数允许上限 MiB（预设 1024）",
	"",
	"const CHUNK_SIZE = 1024 * 1024; // 1 MiB 静态分块",
	"",
	"// Isolate 冷启动时一次性生成 1 MiB 不可压缩伪随机资料（避免全 0 资料被压缩导致测速失真）",
	"const STATIC_CHUNK = new Uint8Array(CHUNK_SIZE);",
	"(() => {",
	"  const view = new Uint32Array(STATIC_CHUNK.buffer);",
	"  let x = 0x9e3779b9;",
	"  for (let i = 0; i < view.length; i++) {",
	"    x ^= x << 13;",
	"    x ^= x >>> 17;",
	"    x ^= x << 5;",
	"    view[i] = x;",
	"  }",
	"})();",
	"",
	"function normalizeSecretPath(raw) {",
	"  const trimmed = String(raw || '').trim();",
	"  if (!trimmed) return null;",
	"  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;",
	"}",
	"",
	"function parsePositiveInt(raw, fallback) {",
	"  const n = Number(raw);",
	"  if (!Number.isFinite(n) || n <= 0) return fallback;",
	"  return Math.floor(n);",
	"}",
	"",
	"function parseTotalBytes(url, defaultBytes, maxBytes) {",
	"  const raw = url.searchParams.get('bytes');",
	"  if (!raw) return defaultBytes;",
	"  const n = Number(raw);",
	"  if (!Number.isFinite(n) || n <= 0) return defaultBytes;",
	"  return Math.min(Math.max(Math.floor(n), 1024), maxBytes);",
	"}",
	"",
	"function parseRange(rangeHeader, totalBytes) {",
	"  if (!rangeHeader) return null;",
	"  const match = /^bytes=(\\d*)-(\\d*)$/i.exec(rangeHeader.trim());",
	"  if (!match) return null;",
	"",
	"  const startStr = match[1];",
	"  const endStr = match[2];",
	"  if (startStr === '' && endStr === '') return null;",
	"",
	"  let start;",
	"  let end;",
	"  if (startStr === '') {",
	"    const suffixLen = Number(endStr);",
	"    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };",
	"    start = Math.max(0, totalBytes - suffixLen);",
	"    end = totalBytes - 1;",
	"  } else {",
	"    start = Number(startStr);",
	"    end = endStr === '' ? totalBytes - 1 : Math.min(Number(endStr), totalBytes - 1);",
	"  }",
	"",
	"  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalBytes || start > end) {",
	"    return { invalid: true };",
	"  }",
	"  return { invalid: false, start, end };",
	"}",
	"",
	"function createSliceStream(startByte, lengthBytes) {",
	"  let pos = startByte;",
	"  let remaining = lengthBytes;",
	"  let cancelled = false;",
	"",
	"  return new ReadableStream({",
	"    pull(controller) {",
	"      if (cancelled || remaining <= 0) {",
	"        controller.close();",
	"        return;",
	"      }",
	"      const offsetInChunk = pos % CHUNK_SIZE;",
	"      const take = Math.min(remaining, CHUNK_SIZE - offsetInChunk);",
	"      const slice = (offsetInChunk === 0 && take === CHUNK_SIZE)",
	"        ? STATIC_CHUNK",
	"        : STATIC_CHUNK.subarray(offsetInChunk, offsetInChunk + take);",
	"",
	"      controller.enqueue(slice);",
	"      pos += take;",
	"      remaining -= take;",
	"",
	"      if (remaining <= 0) {",
	"        controller.close();",
	"      }",
	"    },",
	"    cancel() {",
	"      cancelled = true;",
	"    }",
	"  });",
	"}",
	"",
	"export default {",
	"  async fetch(request, env) {",
	"    if (request.method !== 'GET' && request.method !== 'HEAD') {",
	"      return new Response('Method Not Allowed', { status: 405 });",
	"    }",
	"",
	"    const secretPath = normalizeSecretPath(env && env.SECRET_PATH);",
	"    if (!secretPath) {",
	"      return new Response('Missing SECRET_PATH environment variable', { status: 503 });",
	"    }",
	"",
	"    const url = new URL(request.url);",
	"    if (url.pathname !== secretPath) {",
	"      return new Response('Not Found', { status: 404 });",
	"    }",
	"",
	"    const maxMb = parsePositiveInt(env && env.MAX_MB, 1024);",
	"    const defaultMb = Math.min(parsePositiveInt(env && env.DEFAULT_MB, 200), maxMb);",
	"    const maxBytes = maxMb * 1024 * 1024;",
	"    const defaultBytes = defaultMb * 1024 * 1024;",
	"",
	"    const totalBytes = parseTotalBytes(url, defaultBytes, maxBytes);",
	"    const range = parseRange(request.headers.get('Range'), totalBytes);",
	"",
	"    if (range && range.invalid) {",
	"      return new Response('Range Not Satisfiable', {",
	"        status: 416,",
	"        headers: {",
	"          'Content-Range': `bytes */${totalBytes}`,",
	"          'Cache-Control': 'no-store, no-transform'",
	"        }",
	"      });",
	"    }",
	"",
	"    const start = range ? range.start : 0;",
	"    const end = range ? range.end : totalBytes - 1;",
	"    const contentLength = end - start + 1;",
	"    const status = range ? 206 : 200;",
	"",
	"    const headers = {",
	"      'Content-Type': 'application/octet-stream',",
	"      'Content-Length': String(contentLength),",
	"      'Accept-Ranges': 'bytes',",
	"      'Cache-Control': 'no-store, no-transform',",
	"      'X-Content-Type-Options': 'nosniff'",
	"    };",
	"    if (range) {",
	"      headers['Content-Range'] = `bytes ${start}-${end}/${totalBytes}`;",
	"    }",
	"",
	"    if (request.method === 'HEAD') {",
	"      return new Response(null, { status, headers });",
	"    }",
	"",
	"    const body = createSliceStream(start, contentLength);",
	"    return new Response(body, { status, headers });",
	"  }",
	"};"
].join('\n');

var AI_UNSUPPORTED_COLOS = [
	'HKG', 'MFM', 'DME', 'LED', 'MSQ',
	'PKX', 'SHA', 'CAN', 'SZX', 'FUO', 'FOC', 'HAK', 'SJW', 'TNA', 'TAO',
	'KHN', 'KWE', 'HGH', 'CZX', 'KMG', 'CGO', 'TYN', 'CSX', 'DLC', 'CKG',
	'XFN', 'JXG', 'XIY', 'TEN', 'HYN', 'ACX', 'LYA', 'AVA', 'LHW', 'WUH', 'CGD'
];

var COLO_GROUPS = [
	{
		region: '亚太地区（含台湾/日本/韩国/东南亚/南亚/港澳/中国大陆）',
		items: [
			['HKG', '香港'], ['MFM', '澳门'], ['TPE', '台北'], ['KHH', '高雄'],
			['NRT', '东京'], ['KIX', '大阪'], ['FUK', '福冈'], ['OKA', '冲绳'],
			['ICN', '首尔'], ['SIN', '新加坡'], ['KUL', '吉隆坡'], ['JHB', '新山'],
			['KCH', '古晋'], ['BKK', '曼谷'], ['CNX', '清迈'], ['URT', '素叻他尼'],
			['MNL', '马尼拉'], ['CEB', '宿雾'], ['CRK', '克拉克'], ['CGY', '卡加延德奥罗'],
			['CGK', '雅加达'], ['DPS', '峇里岛'], ['JOG', '日惹'], ['MLG', '玛琅'],
			['HAN', '河内'], ['SGN', '胡志明市'], ['DAD', '岘港'], ['PNH', '金边'],
			['VTE', '永珍'], ['BWN', '斯里巴加湾'], ['GUM', '关岛'], ['ULN', '乌兰巴托'],
			['DEL', '新德里'], ['BOM', '孟买'], ['BLR', '班加罗尔'], ['MAA', '清奈'],
			['HYD', '海得拉巴'], ['CCU', '加尔各答'], ['AMD', '艾哈迈达巴德'], ['PNQ', '浦那'],
			['COK', '柯枝'], ['CNN', '坎努尔'], ['CJB', '哥印拜陀'], ['IXC', '昌迪加尔'],
			['JAI', '斋浦尔'], ['LKO', '勒克瑙'], ['PAT', '巴特那'], ['BBI', '布巴内什瓦尔'],
			['AGR', '阿格拉'], ['KNU', '坎普尔'], ['NAG', '那格浦尔'], ['BDQ', '巴罗达'],
			['UDR', '乌代浦'], ['AIP', '贾朗达尔'], ['LUH', '卢迪亚纳'], ['JRG', '桑巴尔普尔'],
			['TEZ', '提兹普尔'], ['DAC', '达卡'], ['CGP', '吉大港'], ['CMB', '可伦坡'],
			['MLE', '马列'], ['KTM', '加德满都'], ['PBH', '廷布'], ['ISB', '伊斯兰马巴德'],
			['KHI', '喀拉蚩'], ['LHE', '拉合尔'], ['NQZ', '阿斯塔纳'], ['FRU', '比什凯克'],
			['DYU', '杜尚别'], ['PKX', '北京'], ['SHA', '上海'], ['CAN', '广州'],
			['SZX', '深圳'], ['FUO', '佛山'], ['FOC', '福州'], ['HAK', '海口'],
			['SJW', '衡水'], ['TNA', '济南'], ['TAO', '青岛'], ['KHN', '南昌'],
			['KWE', '贵阳'], ['HGH', '绍兴'], ['CZX', '常州'], ['KMG', '昆明'],
			['CGO', '郑州'], ['TYN', '阳泉'], ['CSX', '长沙'], ['DLC', '大连'],
			['CKG', '重庆'], ['XFN', '襄阳'], ['JXG', '嘉兴'], ['XIY', '宝鸡'],
			['TEN', '铜仁'], ['HYN', '台州'], ['ACX', '兴义'], ['LYA', '洛阳'],
			['AVA', '安顺'], ['LHW', '兰州'], ['WUH', '武汉'], ['CGD', '常德']
		]
	},
	{
		region: '北美洲（美国/加拿大/墨西哥/加勒比）',
		items: [
			['SJC', '圣荷西'], ['LAX', '洛杉矶'], ['SFO', '旧金山'], ['SMF', '沙加缅度'],
			['SAN', '圣地牙哥'], ['SEA', '西雅图'], ['PDX', '波特兰'], ['LAS', '拉斯维加斯'],
			['PHX', '凤凰城'], ['DEN', '丹佛'], ['SLC', '盐湖城'], ['ABQ', '阿尔伯克基'],
			['HNL', '檀香山'], ['ANC', '安克拉治'], ['ORD', '芝加哥'], ['DFW', '达拉斯'],
			['IAH', '休士顿'], ['AUS', '奥斯汀'], ['SAT', '圣安东尼奥'], ['OKC', '奥克拉荷马市'],
			['MCI', '堪萨斯城'], ['STL', '圣路易斯'], ['OMA', '奥马哈'], ['MSP', '明尼阿波利斯'],
			['FSD', '苏福尔斯'], ['MEM', '孟菲斯'], ['BNA', '纳许维尔'], ['IAD', '华盛顿'],
			['EWR', '纽瓦克'], ['JFK', '纽约'], ['BOS', '波士顿'], ['PHL', '费城'],
			['PIT', '匹兹堡'], ['CLE', '克里夫兰'], ['CMH', '哥伦布'], ['CVG', '辛辛那提'],
			['DTW', '底特律'], ['IND', '印第安纳波利斯'], ['CLT', '夏洛特'], ['RDU', '罗利达勒姆'],
			['ATL', '亚特兰大'], ['MIA', '迈阿密'], ['TPA', '坦帕'], ['JAX', '杰克逊维尔'],
			['TLH', '塔拉哈西'], ['BGR', '班戈'], ['ORF', '诺福克'], ['RIC', '里奇蒙'],
			['YYZ', '多伦多'], ['YUL', '蒙特娄'], ['YVR', '温哥华'], ['YYC', '卡加利'],
			['YWG', '温尼伯'], ['YXE', '萨斯卡通'], ['YHZ', '哈利法克斯'], ['MEX', '墨西哥城'],
			['GDL', '瓜达拉哈拉'], ['QRO', '克雷塔罗'], ['MTY', '蒙特雷'], ['GUA', '瓜地马拉市'],
			['SJU', '圣胡安'], ['KIN', '京斯敦'], ['SDQ', '圣多明哥'], ['STI', '圣地牙哥(多)'],
			['BGI', '布里奇敦']
		]
	},
	{
		region: '欧洲地区（含西欧/北欧/东欧/俄/白俄）',
		items: [
			['LHR', '伦敦'], ['MAN', '曼彻斯特'], ['DUB', '都柏林'], ['AMS', '阿姆斯特丹'],
			['BRU', '布鲁塞尔'], ['LUX', '卢森堡'], ['CDG', '巴黎'], ['LYS', '里昂'],
			['MRS', '马赛'], ['BOD', '波尔多'], ['FRA', '法兰克福'], ['MUC', '慕尼黑'],
			['DUS', '杜塞道夫'], ['TXL', '柏林'], ['HAM', '汉堡'], ['STR', '斯图加特'],
			['ZRH', '苏黎世'], ['GVA', '日内瓦'], ['VIE', '维也纳'], ['BTS', '布拉提斯拉瓦'],
			['PRG', '布拉格'], ['WAW', '华沙'], ['WRO', '弗罗茨瓦夫'], ['BUD', '布达佩斯'],
			['OTP', '布加勒斯特'], ['SOF', '索菲亚'], ['BEG', '贝尔格莱德'], ['ZAG', '萨格勒布'],
			['LJU', '卢比安纳'], ['SKP', '斯科普里'], ['TIA', '地拉那'], ['PRN', '普里斯提纳'],
			['ATH', '雅典'], ['SKG', '塞萨洛尼基'], ['MAD', '马德里'], ['BCN', '巴塞隆纳'],
			['LIS', '里斯本'], ['MXP', '米兰'], ['FCO', '罗马'], ['PMO', '巴勒莫'],
			['MLA', '瓦莱塔'], ['LCA', '尼科西亚'], ['CPH', '哥本哈根'], ['ARN', '斯德哥尔摩'],
			['GOT', '哥德堡'], ['OSL', '奥斯陆'], ['HEL', '赫尔辛基'], ['KEF', '雷克雅维克'],
			['TLL', '塔林'], ['RIX', '里加'], ['VNO', '维尔纽斯'], ['KBP', '基辅'],
			['KIV', '基希涅夫'], ['IST', '伊斯坦堡'], ['ADB', '伊兹密尔'], ['TBS', '第比利斯'],
			['ALA', '阿拉木图'], ['AKX', '阿克托贝'], ['DME', '莫斯科'], ['LED', '圣彼得堡'],
			['MSQ', '明斯克']
		]
	},
	{
		region: '拉丁美洲与加勒比',
		items: [
			['GRU', '圣保罗'], ['GIG', '里约热内卢'], ['VCP', '坎皮纳斯'], ['BSB', '巴西利亚'],
			['CNF', '贝洛奥里藏特'], ['CWB', '库里提巴'], ['POA', '阿雷格里港'], ['FLN', '弗洛里亚诺波利斯'],
			['FOR', '福塔雷萨'], ['REC', '勒西菲'], ['SSA', '萨尔瓦多'], ['BEL', '贝伦'],
			['MAO', '马瑙斯'], ['GYN', '戈亚尼亚'], ['VIX', '维多利亚'], ['CGB', '库亚巴'],
			['PMW', '帕尔马斯'], ['UDI', '乌贝兰迪亚'], ['RAO', '里贝朗普雷图'], ['SJP', '圣若泽杜里奥普雷图'],
			['SJK', '圣若泽杜斯坎普斯'], ['SOD', '索罗卡巴'], ['QWJ', '亚美利加纳'], ['ARU', '阿拉萨图巴'],
			['CFC', '卡萨多尔'], ['XAP', '沙佩科'], ['JOI', '若因维利'], ['NVT', '廷博'],
			['JDO', '北茹阿泽鲁'], ['CAW', '坎普斯'], ['EZE', '布宜诺斯艾利斯'], ['COR', '哥多华'],
			['NQN', '内乌肯'], ['SCL', '圣地牙哥(智)'], ['ARI', '阿里卡'], ['ASU', '亚松森'],
			['BOG', '波哥大'], ['MDE', '麦德林'], ['CLO', '卡利'], ['BAQ', '巴兰基亚'],
			['LIM', '利马'], ['UIO', '基多'], ['GYE', '瓜亚基尔'], ['LPB', '拉巴斯'],
			['PTY', '巴拿马城'], ['SJO', '圣荷西(哥)'], ['TGU', '德古西加巴'], ['SAP', '圣佩德罗苏拉'],
			['GEO', '乔治敦'], ['PBM', '帕拉马里博'], ['POS', '西班牙港'], ['GND', '圣乔治']
		]
	},
	{
		region: '中东地区',
		items: [
			['DXB', '杜拜'], ['DOH', '杜哈'], ['BAH', '麦纳玛'], ['KWI', '科威特城'],
			['MCT', '马斯喀特'], ['DMM', '达曼'], ['RUH', '利雅德'], ['JED', '吉达'],
			['AMM', '安曼'], ['BEY', '贝鲁特'], ['TLV', '特拉维夫'], ['HFA', '海法'],
			['ZDM', '拉马拉'], ['BGW', '巴格达'], ['BSR', '巴斯拉'], ['EBL', '艾比尔'],
			['ISU', '苏莱曼尼亚'], ['NJF', '纳杰夫'], ['XNH', '纳西里耶'], ['GYD', '巴库'],
			['LLK', '阿斯塔拉'], ['EVN', '叶里温']
		]
	},
	{
		region: '非洲地区',
		items: [
			['JNB', '约翰尼斯堡'], ['CPT', '开普敦'], ['DUR', '德班'], ['GBE', '嘉柏隆里'],
			['WDH', '温荷克'], ['HRE', '哈拉雷'], ['MPM', '马布多'], ['LUN', '路沙卡'],
			['LLW', '里朗威'], ['TNR', '安塔那那利佛'], ['MRU', '路易港'], ['RUN', '圣但尼'],
			['NBO', '奈洛比'], ['MBA', '蒙巴萨'], ['DAR', '三兰港'], ['KGL', '吉佳利'],
			['EBB', '坎帕拉'], ['ADD', '阿迪斯阿贝巴'], ['JIB', '吉布地'], ['CAI', '开罗'],
			['ALG', '阿尔及尔'], ['ORN', '瓦赫兰'], ['AAE', '安纳巴'], ['CZL', '君士坦丁'],
			['TUN', '突尼斯'], ['ACC', '阿克拉'], ['LOS', '拉哥斯'], ['DKR', '达卡'],
			['ABJ', '阿比让'], ['ASK', '雅穆苏克罗'], ['OUA', '瓦加杜古'], ['DLA', '杜阿拉'],
			['FIH', '金夏沙'], ['LAD', '罗安达']
		]
	},
	{
		region: '大洋洲',
		items: [
			['SYD', '雪梨'], ['MEL', '墨尔本'], ['BNE', '布里斯本'], ['PER', '伯斯'],
			['ADL', '阿德莱德'], ['CBR', '坎培拉'], ['HBA', '荷巴特'], ['AKL', '奥克兰'],
			['CHC', '基督城'], ['SUV', '苏瓦'], ['PPT', '大溪地'], ['NOU', '努美阿']
		]
	}
];

function generateRandomSecretPath() {
	var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
	var out = '/cfip-speed-';
	var i;
	if (window.crypto && window.crypto.getRandomValues) {
		var buf = new Uint8Array(12);
		window.crypto.getRandomValues(buf);
		for (i = 0; i < buf.length; i++)
			out += chars.charAt(buf[i] % chars.length);
		return out;
	}
	for (i = 0; i < 12; i++)
		out += chars.charAt(Math.floor(Math.random() * chars.length));
	return out;
}

function copyTextWithFeedback(text, targetEl, btnEl, origLabel) {
	function onSuccess() {
		if (btnEl) {
			btnEl.textContent = _('已复制！');
			window.setTimeout(function() {
				btnEl.textContent = origLabel;
			}, 2000);
		}
	}
	function fallbackCopy() {
		if (!targetEl)
			return false;
		targetEl.focus();
		targetEl.select();
		if (typeof targetEl.setSelectionRange === 'function')
			targetEl.setSelectionRange(0, text.length);
		try {
			if (document.execCommand('copy')) {
				onSuccess();
				return true;
			}
		} catch (e) {}
		ui.addNotification(null, E('p', _('自动复制受限，已全选文字，请按 Ctrl+C 手动复制。')), 'info');
		return false;
	}
	if (navigator.clipboard && window.isSecureContext) {
		navigator.clipboard.writeText(text).then(onSuccess).catch(fallbackCopy);
	} else {
		fallbackCopy();
	}
}

function showWorkerModal() {
	var secretPathInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'readonly': 'readonly',
		'style': 'flex:1 1 auto; min-width:180px; font-family:monospace;',
		'value': generateRandomSecretPath()
	});

	var testCmdPre = E('pre', {
		'style': 'margin:6px 0 0 0; padding:8px 10px; background:#1e1e1e; color:#d4d4d4; border-radius:4px; font-size:12px; line-height:1.45; white-space:pre-wrap; overflow-wrap:anywhere;'
	}, '');

	function updateTestCmd() {
		var p = secretPathInput.value;
		testCmdPre.textContent =
			'curl -sS -D - -o /dev/null -r 0-65535 "https://speed.yourdomain.com' + p + '"\n' +
			'# 预期应回传 HTTP 206 及 content-range: bytes 0-65535/209715200';
	}
	updateTestCmd();

	var copyPathBtn = E('button', {
		'type': 'button',
		'class': 'btn cbi-button cbi-button-action',
		'click': function(ev) {
			ev.preventDefault();
			copyTextWithFeedback(secretPathInput.value, secretPathInput, copyPathBtn, _('复制路径'));
		}
	}, _('复制路径'));

	var regenPathBtn = E('button', {
		'type': 'button',
		'class': 'btn cbi-button cbi-button-neutral',
		'click': function(ev) {
			ev.preventDefault();
			secretPathInput.value = generateRandomSecretPath();
			updateTestCmd();
		}
	}, _('换一组'));

	var codeArea = E('textarea', {
		'readonly': 'readonly',
		'rows': '15',
		'style': 'width:100%; box-sizing:border-box; font-family:monospace; font-size:12px; line-height:1.45; padding:10px; background:#1e1e1e; color:#d4d4d4; border:1px solid #444; border-radius:4px; resize:vertical; white-space:pre;'
	}, WORKER_CODE);

	var copyCodeBtn = E('button', {
		'type': 'button',
		'class': 'btn cbi-button cbi-button-positive',
		'click': function(ev) {
			ev.preventDefault();
			copyTextWithFeedback(WORKER_CODE, codeArea, copyCodeBtn, _('一键复制 Worker 代码'));
		}
	}, _('一键复制 Worker 代码'));

	ui.showModal(_('自建 Cloudflare Workers 测速端点（免改代码版・免费额度教学）'), [
		E('div', { 'style': 'max-height:70vh; overflow-y:auto; padding-right:4px; overscroll-behavior:contain;' }, [
			E('p', { 'style': 'margin-top:0; margin-bottom:8px;' },
				_('此 Worker 脚本所有设定皆改为读取 Cloudflare 环境变数，贴上部署一次后代码永远不用修改。本插件已将「延迟 / HTTPing / 网域 WS 探测」与「大档下载测速」完全分离：前段探测一律走 Cloudflare 官方端点，最后仅抽取延迟最低的少量候选 IP 呼叫你的 Worker 下载（无论是否开启「自动展开 /24」，每次都只消耗约 25–60 次请求，免费额度每日 10 万次完全够用）。')),
			E('h4', { 'style': 'margin:10px 0 6px 0;' }, _('部署步骤（4 步完成）')),
			E('ol', { 'style': 'margin:0 0 10px 18px; padding:0; line-height:1.6;' }, [
				E('li', {}, _('登入 Cloudflare Dashboard → Workers & Pages → Create → Start with Hello World! → Deploy → 点击 Edit code，清空并贴上下方 worker.js 代码后点击 Deploy。')),
				E('li', {}, [
					_('进入该 Worker 的 '),
					E('strong', {}, 'Settings → Variables and Secrets → Add'),
					_('，新增变数 '),
					E('code', {}, 'SECRET_PATH'),
					_('（建议类型选 Secret），贴入随机私密路径（可选另加 '),
					E('code', {}, 'DEFAULT_MB'),
					_(' 预设 200、'),
					E('code', {}, 'MAX_MB'),
					_(' 预设 1024）：')
				]),
				E('div', { 'style': 'display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin:6px 0 8px 0;' }, [
					secretPathInput, copyPathBtn, regenPathBtn
				]),
				E('li', {}, [
					_('进入 '),
					E('strong', {}, 'Settings → Domains & Routes → Add → Custom Domain'),
					_('，绑定你自己的子网域（例如 '),
					E('code', {}, 'speed.yourdomain.com'),
					_('，切勿使用会被污染的 *.workers.dev）。')
				]),
				E('li', {}, [
					_('回到本插件：将「下载测速 URL 来源」设为「自定义测速 URL」，填入 '),
					E('code', {}, 'https://speed.yourdomain.com' + _('（加上你的 SECRET_PATH）')),
					_(' 即可（已内建分离测速保护，无论是否展开 /24 皆不会消耗多余额度）。')
				])
			]),
			E('div', { 'style': 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin:10px 0 6px 0;' }, [
				E('strong', {}, _('Worker 完整代码（worker.js，直接贴上即可）')),
				copyCodeBtn
			]),
			codeArea,
			E('h4', { 'style': 'margin:12px 0 4px 0;' }, _('SSH 快速验证指令（部署后执行）')),
			testCmdPre
		]),
		E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, [
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-apply',
				'click': ui.hideModal
			}, _('关闭视窗'))
		])
	]);
}

function getAllSupportedAiColos() {
	var all = [];
	COLO_GROUPS.forEach(function(grp) {
		grp.items.forEach(function(pair) {
			if (AI_UNSUPPORTED_COLOS.indexOf(pair[0]) === -1 && all.indexOf(pair[0]) === -1)
				all.push(pair[0]);
		});
	});
	return all;
}

function parseColoList(val) {
	return String(val || '')
		.toUpperCase()
		.split(',')
		.map(function(s) { return s.replace(/[^A-Z]/g, ''); })
		.filter(function(s) { return s.length > 0; });
}

function setInputValue(inputEl, newVal) {
	if (!inputEl)
		return;
	inputEl.value = newVal;
	inputEl.dispatchEvent(new Event('input', { bubbles: true }));
	inputEl.dispatchEvent(new Event('change', { bubbles: true }));
}

function getFormOptionValue(formMap, sectionId, optionName, fallbackVal) {
	if (formMap && typeof formMap.lookupOption === 'function') {
		var opts = formMap.lookupOption(optionName, sectionId);
		if (opts && opts[0] && typeof opts[0].formvalue === 'function') {
			var fv = opts[0].formvalue(sectionId);
			if (fv !== undefined && fv !== null && fv !== '')
				return String(fv);
		}
	}
	var el = document.getElementById('widget.cbid.cfip.' + sectionId + '.' + optionName);
	if (el) {
		if (el.value !== undefined && el.value !== '')
			return String(el.value);
		var inner = el.querySelector('select, input[type="hidden"], input');
		if (inner && inner.value !== undefined && inner.value !== '')
			return String(inner.value);
	}
	var saved = uci.get('cfip', sectionId, optionName);
	if (saved !== undefined && saved !== null && saved !== '')
		return String(saved);
	return fallbackVal;
}

function getCurrentColoMode(formMap) {
	return getFormOptionValue(formMap, 'main', 'colo_mode', 'blacklist');
}

function showColoModal(inputEl, formMap) {
	var mode = getCurrentColoMode(formMap);
	var isBlacklist = (mode === 'blacklist');
	var badgeEls = [];
	var groupContainers = [];

	function refreshBadges() {
		var selected = parseColoList(inputEl ? inputEl.value : '');
		badgeEls.forEach(function(entry) {
			var active = selected.indexOf(entry.code) !== -1;
			entry.btn.style.background = active ? (isBlacklist ? '#c82333' : '#0069d9') : '';
			entry.btn.style.color = active ? '#fff' : '';
			entry.btn.style.borderColor = active ? (isBlacklist ? '#bd2130' : '#0062cc') : '#555';
		});
	}

	var searchInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'style': 'width:100%; box-sizing:border-box; margin-bottom:10px;',
		'placeholder': _('搜寻机房代码或城市名称（例如 NRT、东京、HKG、伦敦）...'),
		'input': function() {
			var q = String(searchInput.value || '').trim().toUpperCase();
			groupContainers.forEach(function(gc) {
				var visibleCount = 0;
				gc.items.forEach(function(item) {
					var match = !q || item.searchKey.indexOf(q) !== -1;
					item.btn.style.display = match ? '' : 'none';
					if (match)
						visibleCount++;
				});
				gc.el.style.display = (visibleCount > 0) ? '' : 'none';
			});
		}
	});

	var groupNodes = COLO_GROUPS.map(function(grp) {
		var itemRefs = [];
		var btns = grp.items.map(function(pair) {
			var code = pair[0];
			var city = pair[1];
			var label = code + ' ' + city;
			var btn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button',
				'style': 'margin:0; padding:5px 10px; font-size:13px; line-height:1.4; border:1px solid #555; transition:none; transform:none; box-shadow:none;',
				'click': function() {
					var list = parseColoList(inputEl ? inputEl.value : '');
					var idx = list.indexOf(code);
					if (idx === -1)
						list.push(code);
					else
						list.splice(idx, 1);
					setInputValue(inputEl, list.join(','));
					refreshBadges();
				}
			}, label);
			badgeEls.push({ code: code, btn: btn });
			itemRefs.push({ btn: btn, searchKey: label.toUpperCase() });
			return btn;
		});

		var grpDiv = E('div', { 'style': 'margin-bottom:14px;' }, [
			E('h4', { 'style': 'margin:6px 0 8px 0;' }, _(grp.region) + ' (' + grp.items.length + ')'),
			E('div', { 'style': 'display:flex; flex-wrap:wrap; gap:6px;' }, btns)
		]);
		groupContainers.push({ el: grpDiv, items: itemRefs });
		return grpDiv;
	});

	refreshBadges();

	var quickBtns = [];
	if (isBlacklist) {
		quickBtns.push(E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-negative',
			'click': function() {
				setInputValue(inputEl, AI_UNSUPPORTED_COLOS.join(','));
				refreshBadges();
			}
		}, _('一键排除不支援 AI 地区 (港/澳/中/俄/白)')));
		quickBtns.push(E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function() {
				setInputValue(inputEl, 'HKG,MFM');
				refreshBadges();
			}
		}, _('仅排除港澳 (HKG,MFM)')));
	} else {
		quickBtns.push(E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function() {
				setInputValue(inputEl, 'NRT,KIX,ICN,SIN,TPE,SJC,LAX,ORD');
				refreshBadges();
			}
		}, _('填入常用非香港 (日/韩/新/台/美)')));
		quickBtns.push(E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-positive',
			'click': function() {
				setInputValue(inputEl, getAllSupportedAiColos().join(','));
				refreshBadges();
			}
		}, _('一键勾选全球支援 AI 地区')));
	}
	quickBtns.push(E('button', {
		'type': 'button',
		'class': 'btn cbi-button cbi-button-reset',
		'click': function() {
			setInputValue(inputEl, '');
			refreshBadges();
		}
	}, _('清空全部')));

	ui.showModal(_('Cloudflare 全球机房代码表 (-cfcolo)'), [
		E('p', { 'style': 'margin-bottom:8px;' },
			isBlacklist
				? _('目前为【黑名单模式】：红色标记的机房将被排除，其余全球机房全数收录（留空代表全部允许）。')
				: _('目前为【白名单模式】：蓝色标记的机房将被保留（留空代表全部允许）。')),
		searchInput,
		E('div', { 'style': 'margin-bottom:10px; display:flex; gap:8px; flex-wrap:wrap;' }, quickBtns),
		E('div', {
			'style': 'max-height:52vh; overflow-y:auto; padding:6px 8px 6px 2px; overscroll-behavior:contain; transform:translateZ(0); backface-visibility:hidden;'
		}, groupNodes),
		E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, [
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-positive',
				'click': ui.hideModal
			}, _('完成并关闭'))
		])
	]);
}

function formatPhase(phase) {
	var map = {
		idle: _('空闲待命'),
		collecting_sources: _('正在抓取与合并 IP 源...'),
		probing: _('正在进行延迟与下载测速...'),
		syncing: _('正在上传至 GitHub...')
	};
	return map[phase] || phase || _('未知');
}

function formatSyncStatus(st) {
	var map = {
		never: _('尚未执行'),
		success: _('上传成功'),
		unchanged: _('内容无变化（已略过）'),
		failed: _('上传失败（请检视日志）'),
		disabled: _('未启用远端同步'),
		skipped_empty: _('已触发熔断保护（保留旧清单）')
	};
	return map[st] || st || _('未知');
}

function formatDirectText(st) {
	if (!st || !st.direct_connect)
		return _('已关闭（跟随系统预设路由）');
	var wan = st.wan_dev ? st.wan_dev : _('自动侦测');
	return _('已启用强制直连（WAN: %s + cgroupv2/nft 旁路）').format(wan);
}

function renderResultsRows(tbody, data) {
	while (tbody.firstChild)
		tbody.removeChild(tbody.firstChild);

	var items = (data && Array.isArray(data.items)) ? data.items : [];
	if (items.length === 0) {
		tbody.appendChild(E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td center', 'colspan': '6' }, _('尚无优选结果，请点击上方「立即执行优选并同步」按钮。'))
		]));
		return;
	}

	items.forEach(function(item) {
		tbody.appendChild(E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td' }, String(item.rank || '')),
			E('td', { 'class': 'td' }, E('code', {}, String(item.ip || ''))),
			E('td', { 'class': 'td' }, String(item.latency_ms || '-') + ' ms'),
			E('td', { 'class': 'td' }, String(item.loss || '-')),
			E('td', { 'class': 'td' }, String(item.speed_mbs || '-') + ' MB/s'),
			E('td', { 'class': 'td' }, String(item.colo || '-'))
		]));
	});
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('cfip'),
			callGetStatus(),
			callGetResults(),
			callGetLog()
		]);
	},

	render: function(data) {
		var statusData = data[1] || {};
		var resultsData = data[2] || {};
		var logData = data[3] || {};

		var isRunning = !!statusData.running;
		var isStopping = false;
		var optimisticUntil = 0;

		var statusStateEl = E('strong', {}, formatPhase(statusData.phase));
		var engineEl = E('span', {}, statusData.cfst_ready ? _('CloudflareST 就绪') : _('未安装 cfst（将自动使用 curl 备援）'));
		var directEl = E('span', {}, formatDirectText(statusData));
		var lastRunEl = E('span', {}, statusData.last_run || _('尚未执行'));
		var countEl = E('span', {}, String(statusData.last_count || 0));
		var syncEl = E('span', {}, formatSyncStatus(statusData.last_sync_status) + (statusData.last_sync_time ? (' (' + statusData.last_sync_time + ')') : ''));
		var errEl = E('span', { 'style': 'color:#c00;' }, statusData.last_error || '');

		var lastLogText = (logData && logData.log) || '';
		var logBoxEl = E('pre', {
			'style': 'max-height:320px; overflow:auto; padding:12px; background:#1e1e1e; color:#d4d4d4; border-radius:4px; font-size:14px; line-height:1.5; margin:0; white-space:pre-wrap; overflow-wrap:anywhere;'
		}, lastLogText || _('（目前尚无日志纪录）'));

		var tbody = E('tbody', {});
		renderResultsRows(tbody, resultsData);

		var runBtn, syncBtn;

		function syncRunButtonState() {
			if (isRunning) {
				runBtn.textContent = isStopping ? _('正在停止...') : _('停止优选任务');
				runBtn.className = 'btn cbi-button cbi-button-negative';
				runBtn.style.backgroundColor = '#c82333';
				runBtn.style.borderColor = '#bd2130';
				runBtn.style.color = '#fff';
				runBtn.disabled = isStopping;
				if (syncBtn)
					syncBtn.disabled = true;
			} else {
				runBtn.textContent = _('立即执行优选并同步');
				runBtn.className = 'btn cbi-button cbi-button-apply';
				runBtn.style.backgroundColor = '';
				runBtn.style.borderColor = '';
				runBtn.style.color = '';
				runBtn.disabled = false;
				if (syncBtn)
					syncBtn.disabled = false;
			}
		}

		function applyStatusUpdate(st, r, lg) {
			var nextLog = (lg && lg.log) || '';
			statusStateEl.textContent = formatPhase(st.phase);
			engineEl.textContent = st.cfst_ready ? _('CloudflareST 就绪') : _('未安装 cfst（将自动使用 curl 备援）');
			directEl.textContent = formatDirectText(st);
			lastRunEl.textContent = st.last_run || _('尚未执行');
			countEl.textContent = String(st.last_count || 0);
			syncEl.textContent = formatSyncStatus(st.last_sync_status) + (st.last_sync_time ? (' (' + st.last_sync_time + ')') : '');
			errEl.textContent = st.last_error || '';

			if (st.running) {
				isRunning = true;
				optimisticUntil = 0;
			} else if (Date.now() >= optimisticUntil) {
				isRunning = false;
				isStopping = false;
			}
			syncRunButtonState();

			renderResultsRows(tbody, r);
			if (nextLog !== lastLogText) {
				var wasAtBottom = (logBoxEl.scrollHeight - logBoxEl.scrollTop - logBoxEl.clientHeight) < 40;
				lastLogText = nextLog;
				logBoxEl.textContent = nextLog || _('（目前尚无日志纪录）');
				if (wasAtBottom)
					logBoxEl.scrollTop = logBoxEl.scrollHeight;
			}
		}

		runBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'click': function(ev) {
				ev.preventDefault();
				if (isRunning) {
					if (isStopping)
						return;
					isStopping = true;
					optimisticUntil = 0;
					syncRunButtonState();
					callStopNow().then(function() {
						ui.addNotification(null, E('p', _('已停止背景优选任务。')), 'info');
						isRunning = false;
						isStopping = false;
						syncRunButtonState();
						return Promise.all([callGetStatus(), callGetResults(), callGetLog()]).then(function(res) {
							applyStatusUpdate(res[0] || {}, res[1] || {}, res[2] || {});
						});
					}).catch(function(err) {
						isStopping = false;
						syncRunButtonState();
						ui.addNotification(null, E('p', _('停止失败: ') + String((err && err.message) || err)), 'error');
					});
				} else {
					isRunning = true;
					isStopping = false;
					optimisticUntil = Date.now() + 3000;
					syncRunButtonState();
					callRunNow().then(function() {
						ui.addNotification(null, E('p', _('已启动背景优选任务，可随时点击红色「停止优选任务」按钮中止。')), 'info');
					}).catch(function(err) {
						isRunning = false;
						optimisticUntil = 0;
						syncRunButtonState();
						ui.addNotification(null, E('p', _('启动失败: ') + String((err && err.message) || err)), 'error');
					});
				}
			}
		}, _('立即执行优选并同步'));

		syncBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function(ev) {
				ev.preventDefault();
				if (isRunning)
					return;
				isRunning = true;
				isStopping = false;
				optimisticUntil = Date.now() + 3000;
				syncRunButtonState();
				callSyncGithub().then(function() {
					ui.addNotification(null, E('p', _('已启动 GitHub 上传任务。')), 'info');
				}).catch(function(err) {
					isRunning = false;
					optimisticUntil = 0;
					syncRunButtonState();
					ui.addNotification(null, E('p', _('启动失败: ') + String((err && err.message) || err)), 'error');
				});
			}
		}, _('仅上传现有清单至 GitHub'));

		syncRunButtonState();

		var m, s, o;

		var dlBtn = E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'click': ui.createHandlerFn(this, function() {
				var arch = getFormOptionValue(m, 'main', 'cfst_arch', 'amd64');
				var curProxyPreset = getFormOptionValue(m, 'main', 'github_proxy_preset', '');
				var savedProxyPreset = String(uci.get('cfip', 'main', 'github_proxy_preset') || '');
				var curApiProxy = getFormOptionValue(m, 'main', 'github_api_proxy', '');
				var savedApiProxy = String(uci.get('cfip', 'main', 'github_api_proxy') || '');
				var curBin = getFormOptionValue(m, 'main', 'cfst_bin', '/usr/bin/cfst');
				var savedBin = String(uci.get('cfip', 'main', 'cfst_bin') || '/usr/bin/cfst');
				if (curProxyPreset !== savedProxyPreset || curApiProxy !== savedApiProxy || curBin !== savedBin) {
					ui.addNotification(null, E('p', _('提醒：下载反代或路径变更尚未「储存并套用」，本次下载仍会使用已储存的设定。')), 'warning');
				}
				ui.addNotification(null, E('p', _('正在下载 CloudflareST (%s)...').format(arch)), 'info');
				return callDownloadCfst(arch).then(function(res) {
					if (res && res.ok)
						ui.addNotification(null, E('p', String(res.message)), 'info');
					else
						ui.addNotification(null, E('p', String((res && res.message) || _('下载失败'))), 'error');
				});
			})
		}, _('下载 / 更新 CloudflareST'));

		var clearLogBtn = E('button', {
			'class': 'btn cbi-button cbi-button-reset',
			'click': ui.createHandlerFn(this, function() {
				return callClearLog().then(function() {
					lastLogText = '';
					logBoxEl.textContent = _('（日志已清空）');
				});
			})
		}, _('清空日志'));

		var statusSection = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('即时运行状态')),
			E('div', { 'class': 'table' }, [
				E('div', { 'class': 'tr' }, [
					E('div', { 'class': 'td left', 'style': 'width:25%' }, _('目前阶段')),
					E('div', { 'class': 'td left' }, statusStateEl)
				]),
				E('div', { 'class': 'tr' }, [
					E('div', { 'class': 'td left' }, _('测速引擎状态')),
					E('div', { 'class': 'td left' }, engineEl)
				]),
				E('div', { 'class': 'tr' }, [
					E('div', { 'class': 'td left' }, _('直连防代理绕过')),
					E('div', { 'class': 'td left' }, directEl)
				]),
				E('div', { 'class': 'tr' }, [
					E('div', { 'class': 'td left' }, _('上次优选时间 / 数量')),
					E('div', { 'class': 'td left' }, [ lastRunEl, ' / ', countEl, ' IPs' ])
				]),
				E('div', { 'class': 'tr' }, [
					E('div', { 'class': 'td left' }, _('GitHub 同步状态')),
					E('div', { 'class': 'td left' }, [ syncEl, ' ', errEl ])
				])
			]),
			E('div', { 'style': 'margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;' }, [
				runBtn, syncBtn, dlBtn
			])
		]);

		m = new form.Map('cfip', _('Cloudflare IP 优选与 GitHub 同步'),
			_('自动收集官方与自订 IP 源进行延迟/速度筛选，输出优选清单并定时推送至 GitHub 仓库。'));

		s = m.section(form.NamedSection, 'main', 'cfip', _('参数设定'));
		s.anonymous = true;
		s.addremove = false;

		s.tab('general', _('基础与测速设定'));
		s.tab('sources', _('IP 源管理'));
		s.tab('schedule', _('定时任务'));
		s.tab('github', _('GitHub 自动上传'));

		o = s.taboption('general', form.Flag, 'enabled', _('启用优选插件'));
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'direct_connect', _('强制直连测速（绕过本机代理插件）'),
			_('强烈建议开启：清除代理环境变数、绑定 WAN 实体出口，避免经由 OpenClash / Passwall / HomeProxy 测速导致失真。'));
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'direct_nft_bypass', _('启用 cgroupv2 + nftables 代理链旁路'),
			_('仅对测速进程生效（不影响 LAN 设备），自动对代理插件 output 链插入临时 return 并绕过 TUN。'));
		o.depends('direct_connect', '1');
		o.default = '1';

		o = s.taboption('general', form.Value, 'direct_iface', _('指定直连 WAN 介面名称（留空自动侦测）'),
			_('预设留空会自动取得 network.interface.wan 实体介面（如 pppoe-wan、eth1）。'));
		o.depends('direct_connect', '1');
		o.placeholder = 'auto';

		o = s.taboption('general', form.ListValue, 'probe_mode', _('测速引擎模式'));
		o.value('auto', _('自动（优先 CloudflareST，无二进制则自动用 curl）'));
		o.value('cfst', _('强制使用 CloudflareST'));
		o.value('curl', _('仅使用内建轻量 curl'));

		o = s.taboption('general', form.ListValue, 'cfst_arch', _('CloudflareST 目标架构'));
		o.value('amd64', 'x86_64 (amd64)');
		o.value('arm64', 'ARM64 (aarch64)');
		o.value('armv7', 'ARMv7');
		o.value('armv6', 'ARMv6');
		o.value('armv5', 'ARMv5');
		o.value('386', 'x86 (32-bit)');
		o.value('mips', 'MIPS (Big-Endian)');
		o.value('mipsle', 'MIPS (Little-Endian)');
		o.value('mips64', 'MIPS64 (Big-Endian)');
		o.value('mips64le', 'MIPS64 (Little-Endian)');

		o = s.taboption('general', form.ListValue, 'github_proxy_preset', _('GitHub 下载反代镜像（用于下载 CloudflareST）'),
			_('若路由器直连 github.com 下载二进制档缓慢或失败，可选择镜像加速（不会用于传送 PAT Token）。'));
		o.value('', _('不使用反代（直连 / 走路由器预设网路）'));
		o.value('https://ghfast.top', 'ghfast.top（韩国首尔节点）');
		o.value('https://gh-proxy.org', 'gh-proxy.org（gh-proxy 官方新网域）');
		o.value('https://gh-proxy.com', 'gh-proxy.com（高稳定公益镜像）');
		o.value('https://ghproxy.net', 'ghproxy.net（高可用公益镜像）');
		o.value('https://cdn.gh-proxy.com', 'cdn.gh-proxy.com（CDN 加速节点）');
		o.value('https://ghfile.geekertao.top', 'ghfile.geekertao.top（通用加速镜像）');
		o.value('custom', _('自定义反代地址'));

		o = s.taboption('general', form.Value, 'github_api_proxy', _('自定义 GitHub 下载反代地址'));
		o.depends('github_proxy_preset', 'custom');
		o.placeholder = 'https://your-gh-proxy.example.com';

		o = s.taboption('general', form.Value, 'cfst_bin', _('CloudflareST 执行档路径'));
		o.default = '/usr/bin/cfst';

		o = s.taboption('general', form.Flag, 'light_mode', _('轻量模式（推荐，默认开启）'));
		o.default = '1';
		o.rmempty = false;
		o.description = _('启用后强制 HTTPing/仅延迟测速（跳过下载测速与 auto_switch 大文件 URL），默认 -n 15、-t 3；关闭轻量模式后可恢复完整下载测速与高并发。');

		o = s.taboption('general', form.Value, 'ping_times', _('Ping 次数 (-t)'));
		o.datatype = 'uinteger';
		o.default = '3';
		o.placeholder = '3';

		o = s.taboption('general', form.Value, 'download_time', _('下载测速时长秒 (-dt)'));
		o.datatype = 'uinteger';
		o.default = '5';
		o.placeholder = '5';

		o = s.taboption('general', form.Value, 'max_probe_ips', _('单次最大探测 IP 数'));
		o.datatype = 'uinteger';
		o.default = '30';
		o.placeholder = '30';
		o.description = _('合并内置与外部源后参与测速的上限，默认 30。');

		o = s.taboption('general', form.Flag, 'load_protect', _('负载保护（可关闭）'));
		o.default = '1';
		o.rmempty = false;
		o.description = _('读取 /proc/loadavg：超过降级阈值则仅 HTTPing；超过中止阈值则取消本轮并保留旧结果。实测 load≈2.3 不卡顿时请自行调高阈值或关闭。');

		o = s.taboption('general', form.Value, 'load_degrade', _('负载降级阈值 (load1)'));
		o.default = '2.5';
		o.placeholder = '2.5';

		o = s.taboption('general', form.Value, 'load_abort', _('负载中止阈值 (load1)'));
		o.default = '4.0';
		o.placeholder = '4.0';

		o = s.taboption('general', form.Flag, 'httping', _('启用 HTTPing 延迟测速（支援机房黑/白名单过滤）'),
			_('开启后改用 HTTP 协定测速。HTTPing 与机房过滤一律走 Cloudflare 官方 0 流量端点（speed.cloudflare.com/__down?bytes=0），不会消耗自建 Worker 或下载测速源的请求额度。'));
		o.default = '0';

		o = s.taboption('general', form.ListValue, 'colo_mode', _('机房过滤模式'));
		o.depends('httping', '1');
		o.value('blacklist', _('黑名单模式（排除下方填入的机房，其余全球机房全部允许）'));
		o.value('whitelist', _('白名单模式（仅保留下方填入的机房）'));
		o.default = 'blacklist';

		o = s.taboption('general', form.Value, 'cfcolo', _('机房代码列表 (-cfcolo，留空不限地区)'),
			_('点击右侧「?」按钮可开启全球 300+ 机房表并一键排除不支援 AI 的地区；多个代码以英文逗号分隔。'));
		o.depends('httping', '1');
		o.placeholder = 'HKG,MFM,DME,LED,MSQ';
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var widget = form.Value.prototype.renderWidget.apply(this, [section_id, option_index, cfgvalue]);
			var inputEl = (widget.tagName === 'INPUT') ? widget : (widget.querySelector('input') || widget);
			var helpBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-neutral',
				'style': 'margin-left:6px; min-width:30px; font-weight:bold; flex:0 0 auto;',
				'title': _('检视 Cloudflare 全球机房代码表'),
				'click': function(ev) {
					ev.preventDefault();
					showColoModal(inputEl, m);
				}
			}, '?');
			return E('div', { 'style': 'display:flex; align-items:center; flex-wrap:nowrap;' }, [
				widget,
				helpBtn
			]);
		};

		o = s.taboption('general', form.Value, 'verify_domain', _('自订验证网域 / URL（过滤 403 不可用 IP）'),
			_('填入你自己的网域或 WebSocket 端点（如 https://your.domain.com/ws）。会在进入下载测速前先以真实 TLS SNI 实测，自动剔除回传 403 的 IP。'));
		o.placeholder = 'https://your.domain.com/ws';

		o = s.taboption('general', form.Flag, 'verify_ws', _('验证时模拟 WebSocket Upgrade 握手'),
			_('所有候选 IP 皆会在延迟筛选阶段优先完成网域连通性与 WebSocket 验证，通过后才抽取最低延迟节点进行下载测速，不需在下载后重复验证以大幅提速。'));
		o.default = '1';

		o = s.taboption('general', form.Value, 'top_n', _('输出优选 IP 数量'));
		o.datatype = 'range(1,200)';
		o.default = '5';

		o = s.taboption('general', form.Flag, 'auto_expand_24', _('自动展开命中 /24 子网深度优选（默认关闭，开启需确认）'),
			_('【警告】开启会显著增加负载与耗时。开启后执行三轮分离管线；关闭时两轮轻量路径。请仅在明确需要时开启，并建议先关闭其它高负载任务。'));
		o.default = '0';
		o.rmempty = false;
		o.write = function(section_id, value) {
			var self = this;
			if (value === '1' || value === 1 || value === true) {
				if (!window.confirm(_('警告：开启 /24 深度展开会显著增加 CPU 负载与测速耗时，可能导致路由器卡顿。确定仍要开启？'))) {
					value = '0';
				}
			}
			return form.Flag.prototype.write.apply(self, [section_id, value]);
		};

		o = s.taboption('general', form.Value, 'pass2_delay', _('各轮启动前冷却延迟 (秒，防限流)'),
			_('在进入第 2 轮全量精筛或下载测速轮次前各暂停指定秒数，建议设为 10–20 秒避免短时高频限流（0 表示不延迟）。'));
		o.datatype = 'range(0,300)';
		o.default = '15';

		o = s.taboption('general', form.Flag, 'auto_save_24', _('自动将新发现的黄金 /24 网段加入「自订 IP 源」'),
			_('开启后每次扫描若有新的 /24 网段通过所有验证，会自动去重并全部新增至「IP 源管理 → 自订 IP 源」。'));
		o.default = '0';

		o = s.taboption('general', form.ListValue, 'output_format', _('本地与上传清单格式'));
		o.value('ip_only', _('纯 IP（每行一个）'));
		o.value('ip_comment', _('IP#节点(城市):延迟 | 速度（如 104.21.231.10#SEA(西雅图):348ms | 27.76 MB/s）'));
		o.value('csv', _('完整 CSV（含排名/延迟/丢包/速度）'));

		o = s.taboption('general', form.Value, 'output_file', _('本地输出档案路径'));
		o.default = '/etc/cfip/best_ips.txt';

		o = s.taboption('general', form.Value, 'min_latency', _('最小平均延迟下限 (ms，过滤本机代理回环)'),
			_('设为 1 可自动过滤小于 1 ms 的本机代理回环假延迟；设为 0 则不限制。'));
		o.datatype = 'uinteger';
		o.default = '1';

		o = s.taboption('general', form.Value, 'max_latency', _('最大平均延迟上限 (ms)'));
		o.datatype = 'uinteger';
		o.default = '250';

		o = s.taboption('general', form.Value, 'min_speed', _('最低下载速度下限 (MB/s，0 表示不限)'));
		o.datatype = 'ufloat';
		o.default = '0';

		o = s.taboption('general', form.Flag, 'filter_zero_speed', _('过滤下载失败（0.00 MB/s / N/A）节点'),
			_('开启后只要有有效下载测速结果，会自动排除下载速度为 0.00 MB/s 的失败 IP。'));
		o.default = '1';

		o = s.taboption('general', form.Value, 'threads', _('延迟测速并发线程数'));
		o.datatype = 'range(1,1000)';
		o.default = '15';

		o = s.taboption('general', form.ListValue, 'speed_url_preset', _('下载测速 URL 来源（须为 Cloudflare CDN）'),
			_('仅可使用套用 Cloudflare CDN 的网址（Steam / Microsoft / Apple 不走 Cloudflare CDN 会回 403）。推荐 Parallels 或自建 Worker（点击右侧「?」查看教学与免改代码脚本）。'));
		o.value('https://download.parallels.com/desktop/v17/17.1.1-51537/ParallelsDesktop-17.1.1-51537.dmg', _('Parallels v17 官方 DMG (Cloudflare CDN 300MB・推荐)'));
		o.value('https://download.parallels.com/desktop/v18/18.0.1-53056/ParallelsDesktop-18.0.1-53056.dmg', _('Parallels v18 官方 DMG (Cloudflare CDN ~300MB+)'));
		o.value('https://download.parallels.com/desktop/v15/15.1.5-47309/ParallelsDesktop-15.1.5-47309.dmg', _('Parallels v15 官方 DMG (Cloudflare CDN 200MB)'));
		o.value('https://w.7rs.net/speedtest/200MiB.test', _('CloudflareST 官方收录 Workers 测速 (w.7rs.net 200MiB)'));
		o.value('https://down2.178965.xyz/download/200MB.zip', _('CloudflareST 官方收录 CDN 测速 (down2.178965.xyz 200MB)'));
		o.value('https://cfspeed.520131420.xyz/200mb.bin', _('CloudflareST 官方收录 CDN 测速 (cfspeed 200MB)'));
		o.value('https://speed.cloudflare.com/__down?bytes=99999999', _('Cloudflare 官方测速 (95MB，有每日总流量配额限制)'));
		o.value('custom', _('自定义测速 URL'));
		o.default = 'https://download.parallels.com/desktop/v17/17.1.1-51537/ParallelsDesktop-17.1.1-51537.dmg';
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var widget = form.ListValue.prototype.renderWidget.apply(this, [section_id, option_index, cfgvalue]);
			var helpBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-neutral',
				'style': 'margin-left:6px; min-width:30px; font-weight:bold; flex:0 0 auto;',
				'title': _('检视自建 Cloudflare Workers 测速端点代码与教学'),
				'click': function(ev) {
					ev.preventDefault();
					showWorkerModal();
				}
			}, '?');
			return E('div', { 'style': 'display:flex; align-items:center; flex-wrap:nowrap;' }, [
				widget,
				helpBtn
			]);
		};

		o = s.taboption('general', form.Value, 'speed_url', _('自定义下载测速 URL'));
		o.depends('speed_url_preset', 'custom');
		o.default = 'https://download.parallels.com/desktop/v17/17.1.1-51537/ParallelsDesktop-17.1.1-51537.dmg';

		o = s.taboption('general', form.Flag, 'auto_switch_speed_url', _('出现 0 MB/s 或配额满时智慧换源重测'),
			_('建议开启：侦测到 0.00 MB/s 或 429/403 配额限制时，自动跳过同主机网址并优先切换至不同来源（先预检可用性再针对失败 IP 重测，最多轮替 3 个跨源备援）。'));
		o.default = '1';

		o = s.taboption('sources', form.Flag, 'include_cf_v4', _('包含 Cloudflare 官方即时 IPv4 段'),
			_('优先从官方 https://www.cloudflare.com/ips-v4 即时抓取最新列表，离线或失败时自动降级内建清单。'));
		o.default = '1';

		o = s.taboption('sources', form.Flag, 'include_cf_v6', _('包含 Cloudflare 官方即时 IPv6 段'),
			_('优先从官方 https://www.cloudflare.com/ips-v6 即时抓取最新列表，离线或失败时自动降级内建清单。'));
		o.default = '0';

		o = s.taboption('sources', form.TextValue, 'custom_ips', _('自订 IP 源（自动识别 IP / CIDR / 订阅 URL）'),
			_('每行输入一笔，可自由混用 IP（1.1.1.1 / 1.1.1.1:443#备注）、CIDR 网段或远端订阅网址（https://...），支援以 # 开头的注解。'));
		o.rows = 10;
		o.placeholder = '104.16.0.0/13\n1.1.1.1\nhttps://example.com/cf_ips.txt';

		o = s.taboption('schedule', form.Flag, 'peak_cron_enabled', _('启用晚高峰轻量刷新'));
		o.default = '1';
		o.rmempty = false;
		o.description = _('默认 30 19 * * *，强制轻量/-httping，不重启代理。');

		o = s.taboption('schedule', form.Value, 'peak_cron_expr', _('晚高峰 Cron 表达式'));
		o.default = '30 19 * * *';
		o.placeholder = '30 19 * * *';
		o.depends('peak_cron_enabled', '1');

		o = s.taboption('schedule', form.Flag, 'cron_enabled', _('启用定时自动优选'));
		o.rmempty = false;

		o = s.taboption('schedule', form.ListValue, 'cron_preset', _('执行周期'));
		o.value('*/30 * * * *', _('每 30 分钟一次'));
		o.value('0 * * * *', _('每 1 小时一次'));
		o.value('0 */3 * * *', _('每 3 小时一次'));
		o.value('0 */6 * * *', _('每 6 小时一次'));
		o.value('0 */12 * * *', _('每 12 小时一次'));
		o.value('0 4 * * *', _('每天凌晨 04:00'));
		o.value('custom', _('自订 Cron 表达式'));

		o = s.taboption('schedule', form.Value, 'cron_expr', _('自订 Cron 表达式'));
		o.depends('cron_preset', 'custom');
		o.placeholder = '0 */4 * * *';

		o = s.taboption('github', form.Flag, 'github_enabled', _('优选后自动上传至 GitHub'));
		o.rmempty = false;

		o = s.taboption('github', form.Value, 'github_repo', _('目标仓库 (owner/repo)'));
		o.placeholder = 'yourname/cf-best-ips';

		o = s.taboption('github', form.Value, 'github_branch', _('目标分支 (Branch)'));
		o.default = 'main';

		o = s.taboption('github', form.Value, 'github_path', _('仓库内目标档案路径'));
		o.default = 'best_ips.txt';

		o = s.taboption('github', form.Value, 'github_token', _('GitHub Fine-grained PAT Token'),
			_('需具备目标仓库 Contents Read & Write 权限；储存在 /etc/config/cfip (0600)。'));
		o.password = true;

		o = s.taboption('github', form.Value, 'commit_message', _('Git Commit 讯息'));
		o.default = 'chore(cfip): update best Cloudflare IPs';

		o = s.taboption('github', form.Value, 'github_upload_proxy', _('自建 GitHub API 反代地址 (可选)'),
			_('仅建议填写自建的 api.github.com 反代（如 Cloudflare Workers）。切勿将 PAT Token 传送给第三方公开下载站。'));
		o.placeholder = 'https://your-api-proxy.example.com';

		o = s.taboption('github', form.Flag, 'skip_unchanged', _('内容无变化时略过提交'));
		o.default = '1';

		var resultsSection = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('最新优选 IP 清单（依下载速度由高到低排序）')),
			E('table', { 'class': 'table' }, [
				E('thead', {}, [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('排名')),
						E('th', { 'class': 'th' }, _('IP 位址')),
						E('th', { 'class': 'th' }, _('平均延迟')),
						E('th', { 'class': 'th' }, _('丢包率')),
						E('th', { 'class': 'th' }, _('下载速度')),
						E('th', { 'class': 'th' }, _('节点 / 来源'))
					])
				]),
				tbody
			])
		]);

		var logSection = E('div', { 'class': 'cbi-section' }, [
			E('div', { 'style': 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;' }, [
				E('h3', { 'style': 'margin:0;' }, _('运行日志（超过 5MB 自动清除 / 机密 Token 已遮罩）')),
				clearLogBtn
			]),
			logBoxEl
		]);

		poll.add(function() {
			return Promise.all([
				callGetStatus(),
				callGetResults(),
				callGetLog()
			]).then(function(res) {
				applyStatusUpdate(res[0] || {}, res[1] || {}, res[2] || {});
			});
		}, 3);

		return m.render().then(function(formEl) {
			var container = E('div', { 'class': 'cbi-map' }, [
				statusSection,
				formEl,
				resultsSection,
				logSection
			]);
			window.requestAnimationFrame(function() {
				logBoxEl.scrollTop = logBoxEl.scrollHeight;
			});
			return container;
		});
	}
});
