// 由 tools/gen-preload.mjs 產生，不要手改。模組代號 → 該模組本體要用到、殼還沒載入的程式檔。
export const PRELOAD = {
 "users": [
  "modules/users/index.js",
  "modules/users/views/list.js"
 ],
 "perms": [
  "modules/perms/index.js",
  "modules/perms/lib.js",
  "modules/perms/views/audit.js",
  "modules/perms/views/ex.js",
  "modules/perms/views/map.js",
  "modules/perms/views/stores.js"
 ],
 "audit-stock": [
  "modules/audit-shared/api.js",
  "modules/audit-shared/format.js",
  "modules/audit-shared/mock-data.js",
  "modules/audit-shared/ops-checklist.js",
  "modules/audit-shared/sampling.js",
  "modules/audit-shared/umd-bridge.js",
  "modules/audit-shared/years.js",
  "modules/audit-stock/index.js",
  "modules/audit-stock/views/analysis.js",
  "modules/audit-stock/views/fill-cashbox.js",
  "modules/audit-stock/views/fill-submit.js",
  "modules/audit-stock/views/fill.js",
  "modules/audit-stock/views/my.js",
  "modules/audit-stock/views/overview.js",
  "modules/audit-stock/views/report.js",
  "modules/audit-stock/views/stores.js"
 ],
 "audit-ops": [
  "modules/audit-ops/index.js",
  "modules/audit-ops/views/fill-submit.js",
  "modules/audit-ops/views/fill.js",
  "modules/audit-ops/views/my.js",
  "modules/audit-ops/views/overview.js",
  "modules/audit-ops/views/report.js",
  "modules/audit-shared/api.js",
  "modules/audit-shared/format.js",
  "modules/audit-shared/mock-data.js",
  "modules/audit-shared/ops-checklist.js",
  "modules/audit-shared/sampling.js",
  "modules/audit-shared/umd-bridge.js",
  "modules/audit-shared/years.js"
 ],
 "dorm": [
  "modules/dorm/api.js",
  "modules/dorm/index.js",
  "modules/dorm/views/create.js",
  "modules/dorm/views/handover.js",
  "modules/dorm/views/list.js"
 ],
 "staff": [
  "modules/staff-shared/clock-lib.js",
  "modules/staff-shared/clock-ui.js",
  "modules/staff-shared/esc.js",
  "modules/staff-shared/org-fields.js",
  "modules/staff/index.js",
  "modules/staff/views/clockmap.js",
  "modules/staff/views/import.js",
  "modules/staff/views/list-cards.js",
  "modules/staff/views/list.js",
  "modules/staff/views/regions-alerts.js",
  "modules/staff/views/regions-model.js",
  "modules/staff/views/regions.js"
 ],
 "me": [
  "modules/me/index.js",
  "modules/me/perm-block.js",
  "modules/me/views/applies.js",
  "modules/me/views/clock.js",
  "modules/me/views/profile.js",
  "modules/me/views/review.js",
  "modules/me/views/settings.js",
  "modules/me/views/team.js",
  "modules/me/views/unit.js",
  "modules/staff-shared/clock-lib.js",
  "modules/staff-shared/clock-ui.js",
  "modules/staff-shared/esc.js",
  "modules/staff-shared/org-fields.js",
  "modules/staff-shared/viewer.js"
 ],
 "bulletin": [
  "modules/bulletin/frame-size.js",
  "modules/bulletin/index.js",
  "modules/bulletin/nav.js"
 ],
 "approvals": [
  "modules/approvals-shared/amount.js",
  "modules/approvals/actions.js",
  "modules/approvals/cards.js",
  "modules/approvals/index.js",
  "modules/approvals/lib.js",
  "modules/approvals/list-view.js",
  "modules/approvals/menu-place.js",
  "modules/approvals/monthly.js",
  "modules/approvals/photo.js",
  "modules/approvals/route-card.js",
  "modules/approvals/route-text.js",
  "modules/approvals/submit-style.js",
  "modules/approvals/thr-adv.js",
  "modules/approvals/travel-cards.js",
  "modules/approvals/travel-net.js",
  "modules/approvals/travel-state.js",
  "modules/approvals/views/all.js",
  "modules/approvals/views/handle.js",
  "modules/approvals/views/mine.js",
  "modules/approvals/views/sign.js",
  "modules/approvals/views/submit.js",
  "modules/approvals/views/tcfg.js",
  "modules/approvals/views/thr.js",
  "modules/approvals/views/travel-form.js",
  "modules/approvals/widgets.js"
 ],
 "storeops": [
  "modules/storeops/embed.js",
  "modules/storeops/index.js"
 ],
 "inspection": [
  "modules/inspection/index.js",
  "modules/inspection/lib.js",
  "modules/inspection/questions.js",
  "modules/inspection/scoring.js",
  "modules/inspection/views/bank.js",
  "modules/inspection/views/fill.js",
  "modules/inspection/views/list.js"
 ],
 "eng-newstore": [
  "modules/eng-newstore/index.js",
  "modules/eng-shared/calc.js",
  "modules/eng-shared/data.js",
  "modules/eng-shared/sec-changes.js",
  "modules/eng-shared/sec-diary.js",
  "modules/eng-shared/sec-docs.js",
  "modules/eng-shared/sec-handover.js",
  "modules/eng-shared/sec-progress.js",
  "modules/eng-shared/sec-todo.js",
  "modules/eng-shared/sections.js",
  "modules/eng-shared/shell.js",
  "modules/eng-shared/style.js",
  "modules/eng-shared/ui.js"
 ],
 "eng-docs": [
  "modules/eng-docs/index.js",
  "modules/eng-shared/calc.js",
  "modules/eng-shared/data.js",
  "modules/eng-shared/sec-docs.js",
  "modules/eng-shared/style.js",
  "modules/eng-shared/ui.js"
 ],
 "mktplan": [
  "modules/mktplan/dialogs.js",
  "modules/mktplan/index.js",
  "modules/mktplan/lib.js",
  "modules/mktplan/stash.js",
  "modules/mktplan/views/plan.js"
 ],
 "attendance": [
  "modules/attendance/alerts.js",
  "modules/attendance/embed.js",
  "modules/attendance/index.js",
  "modules/attendance/mobile.js"
 ],
 "schedule": [
  "modules/attendance/alerts.js",
  "modules/schedule/alerts.js",
  "modules/schedule/embed.js",
  "modules/schedule/index.js"
 ],
 "payroll": [
  "modules/payroll/bridge.js",
  "modules/payroll/index.js"
 ],
 "eval": [
  "modules/eval-shared/calc.js",
  "modules/eval/index.js",
  "modules/eval/lib.js",
  "modules/eval/seed-mala.js",
  "modules/eval/views/fill.js",
  "modules/eval/views/mine.js",
  "modules/eval/views/newbie.js",
  "modules/eval/views/results.js",
  "modules/eval/views/self.js",
  "modules/eval/views/settings.js"
 ],
 "purchase": [
  "modules/purchase/counts.js",
  "modules/purchase/embed.js",
  "modules/purchase/index.js"
 ],
 "ai-help": [
  "modules/ai-help/editor.js",
  "modules/ai-help/index.js",
  "modules/ai-help/lib.js",
  "modules/ai-help/usage-count.js",
  "modules/ai-help/views/kb.js",
  "modules/ai-help/views/pending.js",
  "modules/ai-help/views/usage.js",
  "platform/helper/client.js"
 ],
 "cashbook": [
  "modules/cashbook/index.js",
  "modules/cashbook/lib/load-xlsx.js",
  "modules/cashbook/lib/matrix.js",
  "modules/cashbook/lib/util.js",
  "modules/cashbook/state.js",
  "modules/cashbook/views/common.js",
  "modules/cashbook/views/export.js",
  "modules/cashbook/views/lock.js",
  "modules/cashbook/views/rows.js",
  "modules/cashbook/views/subjects.js"
 ],
 "transfer-fin": [
  "modules/transfer-fin/bridge.js",
  "modules/transfer-fin/index.js"
 ],
 "pnl": [
  "modules/pnl/bridge.js",
  "modules/pnl/index.js",
  "modules/pnl/lib/api.js",
  "modules/pnl/lib/import-logic.js",
  "modules/pnl/lib/load-xlsx-style.js",
  "modules/pnl/lib/load-xlsx.js",
  "modules/pnl/state.js",
  "modules/pnl/views/common.js",
  "modules/pnl/views/dashboard-lib.js",
  "modules/pnl/views/dashboard.js",
  "modules/pnl/views/entry-lib.js",
  "modules/pnl/views/export-xlsx-lib.js",
  "modules/pnl/views/export-xlsx.js",
  "modules/pnl/views/import.js",
  "modules/pnl/views/inventory-lib.js",
  "modules/pnl/views/inventory.js",
  "modules/pnl/views/month-lib.js",
  "modules/pnl/views/month-picker.js",
  "modules/pnl/views/month.js",
  "modules/pnl/views/settings-inventory.js",
  "modules/pnl/views/settings-lib.js",
  "modules/pnl/views/settings-ops.js",
  "modules/pnl/views/settings-tables.js",
  "modules/pnl/views/settings.js"
 ],
 "remit": [
  "modules/approvals-shared/amount.js",
  "modules/approvals/cards.js",
  "modules/approvals/lib.js",
  "modules/approvals/photo.js",
  "modules/approvals/travel-cards.js",
  "modules/approvals/widgets.js",
  "modules/remit/index.js",
  "modules/remit/lib.js",
  "modules/remit/salary-lib.js",
  "modules/remit/style.js",
  "modules/remit/views/accts.js",
  "modules/remit/views/extra-form.js",
  "modules/remit/views/list.js",
  "modules/remit/views/recur.js",
  "modules/remit/views/salary.js",
  "modules/remit/views/vendors.js"
 ]
};
