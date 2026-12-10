// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl



import('./lib/tools.mjs').then((tools) => {
  const result = tools.installTools();
  process.stdout.write(JSON.stringify({ ok: !!result.ok, log: String(result.log || '').slice(-20000), remedy: result.remedy || null }));
}).catch((e) => { process.stdout.write(JSON.stringify({ ok: false, log: String((e && e.message) || e) })); });
