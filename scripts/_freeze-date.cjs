'use strict';
// 冻结系统时间，生成确定性基线（通过 --require 注入）
const RealDate = Date;
const FIXED = new RealDate('2026-12-30T12:00:00.000Z').getTime();
class FrozenDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
  static now() { return FIXED; }
}
global.Date = FrozenDate;
