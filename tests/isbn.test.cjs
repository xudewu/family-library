'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeISBN, isbn10To13, isbn13To10, cleanISBN, formatISBN, isValidISBN10, isValidISBN13 } = require('../server/isbn.cjs');

test('ISBN 清洗：去除连字符、空格与前缀', () => {
  assert.equal(cleanISBN('ISBN 978-7-5063-6543-7'), '9787506365437');
  assert.equal(cleanISBN(' isbn-13: 978 7 5063 6543 7 '), '9787506365437');
  assert.equal(cleanISBN('7-5063-6543-2'), '7506365432');
});

test('ISBN-13 校验与格式化', () => {
  const n = normalizeISBN('978-7-5063-6543-7');
  assert.equal(n.valid, true);
  assert.equal(n.isbn13, '9787506365437');
  assert.equal(n.isbn10, '750636543X');
  assert.equal(formatISBN(n.isbn13), '978-7-5063-6543-7');
  assert.equal(isValidISBN13('9780306406157'), true);
  assert.equal(isValidISBN13('9780306406158'), false);
});

test('ISBN-10 转 ISBN-13 与 X 校验位', () => {
  assert.equal(isbn10To13('0306406152'), '9780306406157');
  assert.equal(isbn13To10('9780306406157'), '0306406152');
  assert.equal(isValidISBN10('080442957X'), true);
  assert.equal(isbn10To13('080442957X'), '9780804429573');
  assert.equal(normalizeISBN('0-8044-2957-X').isbn13, '9780804429573');
  assert.equal(isbn13To10('9791032305690'), null);
});

test('非法 ISBN 给出明确原因', () => {
  assert.equal(normalizeISBN('').valid, false);
  assert.match(normalizeISBN('12345').reason, /10 位或 13 位/);
  assert.match(normalizeISBN('9787506365438').reason, /校验位/);
  assert.match(normalizeISBN('7506365433').reason, /校验位/);
  assert.match(normalizeISBN('1234567890128').reason, /不是图书 ISBN/);
});
