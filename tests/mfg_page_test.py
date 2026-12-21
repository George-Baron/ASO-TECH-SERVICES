# Manufacturing page (mfg.html) against a mocked server. Run: python3 tests/mfg_page_test.py
import json, os, shutil, tempfile, threading, http.server, functools
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tmp = tempfile.mkdtemp(); shutil.copy(os.path.join(ROOT, 'mfg.html'), tmp)
open(os.path.join(tmp, 'config.js'), 'w').write("window.ASO_CONFIG={url:'https://sb.test',key:'" + 'k' * 40 + "',wms:'https://wms.test'};")
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=tmp); H.log_message = lambda *a, **k: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:%d/mfg.html' % srv.server_address[1]
fails = []
def chk(n, c, d=''):
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else '  ' + str(d)))
    if not c: fails.append(n)
PERMS = {'production': ['mfg.view', 'mfg.edit'], 'manager': ['mfg.view', 'mfg.edit', 'mfg.approve', 'mfg.config'], 'warehouse': ['mfg.view']}
S = {'role': 'production', 'calls': [], 'status': 'draft'}
def ver(): return {'bom': {'id': 'B1', 'no': 'BOM-HQ-0001', 'product_id': 'FG'}, 'ver': {'id': 'V1', 'ver': 1, 'status': S['status'], 'out_qty': 10, 'yield_pct': 100, 'scrap_pct': 0, 'labour': 0, 'overhead': 0, 'maker': 'u'},
    'lines': [{'component': 'RM1', 'qty': 2, 'loss_pct': 0, 'alt_priority': 1}], 'outs': []}
def mock(route):
    req = route.request; path = req.url.split('/mfg/v1')[1].split('?')[0]
    def js(o, code=200): route.fulfill(status=code, content_type='application/json', body=json.dumps(o), headers={'access-control-allow-origin': '*'})
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
    if req.headers.get('authorization') != 'Bearer TOK': return js({'error': 'Sign in first'}, 401)
    body = json.loads(req.post_data) if req.post_data else {}; S['calls'].append((req.method, path, body, req.headers.get('idempotency-key'), req.url))
    if path == '/me': return js({'id': 'u', 'role': S['role'], 'branch': 'B1', 'perms': PERMS[S['role']]})
    if path == '/boms' and req.method == 'GET': return js([{'id': 'B1', 'no': 'BOM-HQ-0001', 'product_id': 'FG', 'product_name': 'Widget <img src=x onerror=window.__x=1>', 'versions': [{'id': 'V1', 'ver': 1, 'status': S['status'], 'maker': 'u'}]}])
    if path == '/boms' and req.method == 'POST': return js({'bom': 'B2', 'ver': 'V2'})
    if path == '/workcentres': return js([{'id': 'W1', 'code': 'WC1', 'name': 'Press', 'capacity_h_day': 8, 'cost_h': 60, 'efficiency': 80}])
    if path == '/routings': return js([])
    if path == '/boms/versions/V1' or path == '/boms/versions/V2': return js(ver())
    if path == '/boms/versions/V1/save': return js(ver())
    if path == '/boms/versions/V1/submit': S['status'] = 'submitted'; return js(ver())
    if path == '/boms/versions/V1/approve':
        if S['role'] != 'manager': return js({'error': 'Your role is not allowed', 'code': 'WMS_FORBIDDEN'}, 403)
        S['status'] = 'approved'; return js(ver())
    if path == '/products/FG/explode': return js({'product': 'FG', 'qty': 1000, 'flat': [{'product': 'RM1', 'qty': 288.75}], 'tree': [{'level': 1, 'parent': 'FG', 'product': 'RM1', 'qty': 288.75, 'primary': True}]})
    if path == '/products/FG/cost': return js({'materials': 1443.75, 'labour': 0, 'overhead': 0, 'routing': 0, 'total': 1443.75, 'unit': 1.44375, 'no_cost_recorded': ['RM9']})
    if path == '/products/NOPE/explode': return js({'error': 'no approved bill of materials applies', 'code': 'MFG_NO_BOM'}, 404)
    if path == '/machines': return js([])
    return js({'error': 'nope'}, 404)
def sb(route):
    req = route.request
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
    route.fulfill(status=200, content_type='application/json', body=json.dumps({'access_token': 'TOK'}), headers={'access-control-allow-origin': '*'})
with sync_playwright() as p:
    br = p.chromium.launch(); ctx = br.new_context(viewport={'width': 1100, 'height': 900}); pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept('reason'))
    ctx.route('https://wms.test/**', mock); ctx.route('https://sb.test/**', sb)
    txt = lambda: pg.evaluate('document.body.innerText'); go = lambda l: (pg.click('button:has-text("%s")' % l), pg.wait_for_timeout(300))
    pg.goto(URL); pg.wait_for_selector('#lf'); pg.fill('#un', 'prod'); pg.fill('#pw', 'x'); pg.fill('#br', 'B1'); pg.click('button:has-text("Sign in")'); pg.wait_for_selector('text=BOM-HQ-0001')
    chk('product name shown as text, not run', pg.evaluate('window.__x') is None and pg.locator('img[src="x"]').count() == 0)
    chk('production can edit and submit but not approve', pg.locator('button:has-text("Edit")').count() == 1 and pg.locator('button:has-text("Approve")').count() == 0 and pg.locator('button:has-text("Import")').count() == 0)
    chk('branch header sent', any(c[1] == '/boms' for c in S['calls']))
    go('Edit'); pg.wait_for_selector('#lines'); chk('lines editor shown', pg.locator('#lines input[data-f=component]').input_value() == 'RM1')
    go('+ Component'); pg.locator('#lines tr').nth(2).locator('input[data-f=component]').fill('RM2'); pg.locator('#lines tr').nth(2).locator('input[data-f=qty]').fill('3')
    go('Save draft'); sv = [c for c in S['calls'] if c[1].endswith('/save')][-1]
    chk('save sends header and both lines', len(sv[2]['lines']) == 2 and sv[2]['lines'][1]['component'] == 'RM2' and sv[2]['lines'][1]['qty'] == '3' and sv[2]['head']['out_qty'] == '10', sv[2])
    chk('saved message', 'Draft saved' in txt(), txt())
    pg.fill('#t_p', 'FG'); go('Materials needed'); chk('explosion shown', '288.75' in txt() and 'RM1' in txt(), txt()); chk('inputs kept after result', pg.input_value('#t_p') == 'FG' and pg.input_value('#t_q') == '1000')
    go('Cost'); chk('missing cost warned', 'No cost recorded for: RM9' in txt() and '1,443.75' in txt(), txt())
    pg.fill('#t_p', 'NOPE'); go('Materials needed'); chk('refusal shown in plain words', 'no approved bill of materials' in txt(), txt())
    go('Submit for approval'); chk('submitted', 'Submitted for approval' in txt() and 'submitted' in txt())
    chk('submitted version cannot be edited by production', pg.locator('button:has-text("Edit")').count() == 0 and pg.locator('button:has-text("Approve")').count() == 0)
    S['calls'].clear(); S['role'] = 'manager'; go('Sign out'); pg.fill('#un', 'mgr'); pg.fill('#pw', 'x'); pg.click('button:has-text("Sign in")'); pg.wait_for_selector('text=BOM-HQ-0001')
    chk('manager sees approve and import', pg.locator('button:has-text("Approve")').count() == 1 and pg.locator('button:has-text("Import earlier BOMs")').count() == 1)
    go('Approve'); chk('approved', 'Approved.' in txt(), txt())
    go('Work centres'); chk('work centres tab', 'WC1' in txt() and '80%' in txt(), txt())
    S['role'] = 'warehouse'; go('Sign out'); pg.fill('#un', 'wh'); pg.fill('#pw', 'x'); pg.click('button:has-text("Sign in")'); pg.wait_for_selector('text=Machines'); go('Bills of materials')
    chk('viewer sees no edit buttons', pg.locator('button:has-text("Edit")').count() == 0 and pg.locator('button:has-text("New bill")').count() == 0 and pg.locator('button:has-text("New version")').count() == 0)
    pg.set_viewport_size({'width': 390, 'height': 800}); chk('no sideways scroll on a phone', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2'), pg.evaluate('document.documentElement.scrollWidth'))
    go('Sign out'); chk('sign out clears the token', pg.evaluate("sessionStorage.getItem('asoMfgTok')") is None)
    chk('no script errors', not errs, errs); br.close()
shutil.rmtree(tmp); print('fail=%d' % len(fails)); raise SystemExit(1 if fails else 0)
