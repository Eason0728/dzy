/**
 * modules/eng-shared/sections.js — 專案裡的六段（順序就是畫面上的順序）。
 * 每一段的約定見施工手冊 SPEC.md 1.2。
 */
'use strict';

import progress from './sec-progress.js';
import todo from './sec-todo.js';
import changes from './sec-changes.js';
import diary from './sec-diary.js';
import handover from './sec-handover.js';
import docs from './sec-docs.js';

export const SECTIONS = [progress, todo, changes, diary, handover, docs];
/** 這個身分（store.viewerOf 的結果）看得到哪幾段 */
export const visible = (v) => SECTIONS.filter((s) => s.can(v));
/** 網址的 tab → 那一段；舊連結的 budget 等於 changes */
export const byId = (id) => SECTIONS.find((s) => s.id === (id === 'budget' ? 'changes' : id)) || null;
export const allCss = () => SECTIONS.map((s) => s.css || '').join('\n');
