/**
 * modules/eng-shared/sections.js — 專案裡的六段（順序就是畫面上的順序）。
 * 每一段看不看得到，由「後端這次有沒有回那一塊資料」決定（can(v, p)），不是前端判斷身分。
 */
'use strict';

import progress from './sec-progress.js';
import todo from './sec-todo.js';
import changes from './sec-changes.js';
import diary from './sec-diary.js';
import handover from './sec-handover.js';
import docs from './sec-docs.js';

export const SECTIONS = [progress, todo, changes, diary, handover, docs];
/** 這個專案後端有回哪幾段 */
export const visible = (v, p) => SECTIONS.filter((s) => s.can(v, p));
/** 網址的 tab → 那一段；舊連結的 budget 等於 changes */
export const byId = (id) => SECTIONS.find((s) => s.id === (id === 'budget' ? 'changes' : id)) || null;
export const allCss = () => SECTIONS.map((s) => s.css || '').join('\n');
