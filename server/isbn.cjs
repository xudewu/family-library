'use strict';

/** ISBN 清洗、校验与 ISBN-10/13 互转（纯函数，无依赖）。 */

function cleanISBN(input) {
  return String(input == null ? '' : input)
    .trim()
    .replace(/^isbn(?:-1[03])?\s*[:：]?\s*/i, '')
    .replace(/[\s\-–—_.]/g, '')
    .toUpperCase();
}

function isValidISBN10(s) {
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const v = s[i] === 'X' ? 10 : Number(s[i]);
    sum += v * (10 - i);
  }
  return sum % 11 === 0;
}

function isValidISBN13(s) {
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(s[12]);
}

function isbn10To13(s) {
  const core = `978${s.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(core[i]) * (i % 2 === 0 ? 1 : 3);
  return `${core}${(10 - (sum % 10)) % 10}`;
}

function isbn13To10(s) {
  if (!s.startsWith('978')) return null;
  const core = s.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(core[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? 'X' : check}`;
}

/**
 * @returns {{valid:boolean, isbn13:string|null, isbn10:string|null, input:string, reason?:string}}
 */
function normalizeISBN(input) {
  const cleaned = cleanISBN(input);
  if (!cleaned) return { valid: false, isbn13: null, isbn10: null, input: '', reason: '请输入 ISBN' };
  if (cleaned.length === 10) {
    if (!isValidISBN10(cleaned)) {
      return { valid: false, isbn13: null, isbn10: null, input: cleaned, reason: 'ISBN-10 校验位不正确' };
    }
    const isbn13 = isbn10To13(cleaned);
    return { valid: true, isbn13, isbn10: cleaned, input: cleaned };
  }
  if (cleaned.length === 13) {
    if (!isValidISBN13(cleaned)) {
      return { valid: false, isbn13: null, isbn10: null, input: cleaned, reason: 'ISBN-13 校验位不正确' };
    }
    if (!cleaned.startsWith('978') && !cleaned.startsWith('979')) {
      return { valid: false, isbn13: null, isbn10: null, input: cleaned, reason: '不是图书 ISBN（需以 978 或 979 开头）' };
    }
    return { valid: true, isbn13: cleaned, isbn10: isbn13To10(cleaned), input: cleaned };
  }
  return { valid: false, isbn13: null, isbn10: null, input: cleaned, reason: 'ISBN 应为 10 位或 13 位' };
}

function formatISBN(isbn) {
  const s = cleanISBN(isbn);
  if (s.length === 13) {
    if (s.startsWith('9787')) return `${s.slice(0, 3)}-${s.slice(3, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`;
    return `${s.slice(0, 3)}-${s.slice(3, 4)}-${s.slice(4, 7)}-${s.slice(7, 12)}-${s.slice(12)}`;
  }
  return s;
}

module.exports = { cleanISBN, isValidISBN10, isValidISBN13, isbn10To13, isbn13To10, normalizeISBN, formatISBN };
