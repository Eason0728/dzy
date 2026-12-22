# -*- coding: utf-8 -*-
"""表單簽核清單頁（我的單／待我簽／待我辦／全部單據）e2e 共用的小工具（2026-12-22 清單改版後：一列一張、點列開右邊面板、動作在面板底部或「⋯」）。
只放選擇器與等待，不放斷言；斷言留在各支測試裡。"""

PANEL = '[data-role="apv-panel"][data-open="1"]'


def panel(page):
    return page.locator(PANEL)


def close_panel(page):
    """面板開著就關掉（手機的整頁明細會蓋住清單，不關就點不到下一列）"""
    loc = page.locator('%s [data-role="panel-close"]:visible' % PANEL)
    if loc.count():
        loc.first.click()
        page.wait_for_selector('[data-role="apv-panel"][data-open="0"]', state='attached', timeout=5000)


def row(page, fid):
    return page.locator('[data-role="apv-card"][data-id="%s"]' % fid)


def open_row(page, fid, detail=True):
    """點一列＝開右邊面板；detail＝等明細（apvGet）讀回來。回面板 locator"""
    close_panel(page)
    row(page, fid).first.click()
    page.wait_for_selector('%s[data-id="%s"]' % (PANEL, fid), state='attached', timeout=10000)
    if detail:
        page.wait_for_selector('%s [data-role="detail-body"]' % PANEL, timeout=10000)
    return panel(page)


def open_monthly(page, lid, detail=True):
    close_panel(page)
    page.locator('[data-role="apv-monthly-card"][data-id="%s"]' % lid).first.click()
    if detail:
        page.wait_for_selector('%s [data-role="monthly-detail-body"]' % PANEL, timeout=10000)
    return panel(page)


def act(page, fid, name, detail=False):
    """開面板、點面板底部的動作鈕（data-act）"""
    pn = open_row(page, fid, detail)
    pn.locator('[data-role="apv-foot"] [data-act="%s"]' % name).click()
    return pn


def foot_acts(page):
    return panel(page).locator('[data-role="apv-foot"] [data-act]').evaluate_all('els => els.map(e => e.dataset.act)')


def menu_act(page, fid, name):
    """全部單據：點該列的「⋯」，再點選單裡的動作（改派、作廢）"""
    row(page, fid).locator('[data-act="menu"]').click()
    page.locator('[data-role="apv-menu"] [data-act="%s"]' % name).click()


def menu_acts(page, fid):
    row(page, fid).locator('[data-act="menu"]').click()
    out = page.locator('[data-role="apv-menu"] [data-act]').evaluate_all('els => els.map(e => e.dataset.act)')
    page.keyboard.press('Escape')
    return out


def wait_list(page, scope):
    """換到某個分頁後：等該分頁的清單骨架出現、不再是「讀取中」"""
    page.wait_for_selector('.apl-root[data-scope="%s"]' % scope, timeout=10000)
    page.wait_for_function("() => !document.querySelector('[data-role=\"view-content\"]').innerText.includes('讀取中')", timeout=10000)
