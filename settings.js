// Налаштування чату: часовий пояс, нагадування, які сповіщення надсилати.
//
// Часовий пояс потрібен у десятках функцій форматування. Щоб не передавати його
// параметром у кожну, використовуємо AsyncLocalStorage: бот "запам'ятовує" пояс
// на час обробки одного повідомлення, а formatTime() просто питає currentTz().

import { AsyncLocalStorage } from 'node:async_hooks';
import { getSettings, DEFAULT_SETTINGS } from './db.js';

// [часовий пояс, назва міста]
export const TIMEZONES = [
  ['Europe/Kyiv', 'Київ'],
  ['Europe/Warsaw', 'Варшава'],
  ['Europe/Prague', 'Прага'],
  ['Europe/Berlin', 'Берлін'],
  ['Europe/Rome', 'Рим'],
  ['Europe/Madrid', 'Мадрид'],
  ['Europe/London', 'Лондон'],
  ['Europe/Lisbon', 'Лісабон'],
  ['America/New_York', 'Нью-Йорк'],
  ['America/Toronto', 'Торонто'],
];

// Варіанти нагадування про матч, хвилин (0 — вимкнено)
export const REMIND_OPTIONS = [15, 30, 60, 120, 0];

// Ранковий дайджест: о котрій годині (0 — вимкнено)
export const DIGEST_OPTIONS = [7, 8, 9, 10, 12, 0];

const storage = new AsyncLocalStorage();

export function currentTz() {
  return storage.getStore() || DEFAULT_SETTINGS.tz;
}

// Виконати fn з часовим поясом цього чату
export function withChat(chatId, fn) {
  const tz = chatId ? getSettings(chatId).tz : DEFAULT_SETTINGS.tz;
  return storage.run(tz, fn);
}

export function withTz(tz, fn) {
  return storage.run(tz, fn);
}

export function cityOf(tz) {
  return TIMEZONES.find(([zone]) => zone === tz)?.[1] || tz;
}
