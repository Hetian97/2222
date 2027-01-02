'use strict';

const assert = require('node:assert/strict');
const { _test } = require('../modules/xinchao-integration.js');

const cases = [
  ['我爱你', 'affection'],
  ['我想你了，抱抱', 'affection'],
  ['我想你帮我看看这个', ''],
  ['我不喜欢你了', 'conflict'],
  ['对不起，别生气了', 'reconciliation'],
  ['我没有生气', 'reconciliation'],
  ['我们和好了', 'reconciliation'],
  ['我有点生气', 'conflict'],
  ['刚才我们吵架了', 'conflict'],
  ['奶奶去世了', 'loss'],
  ['我们分手吧', 'loss'],
  ['我想和你一起睡', 'intimacy'],
  ['抱抱', 'affection'],
  ['喜欢的电影看完了', ''],
  ['我完成报告了', 'task_progress'],
  ['我今天做完作业了', 'task_progress'],
  ['我发现了一个新方法', 'discovery'],
  ['原来如此', 'discovery'],
  ['我想了想，也许我该休息', 'reflection'],
  ['我意识到自己太急了', 'reflection'],
  ['今天和朋友去公园了', 'sharing'],
  ['刚才看到一只猫', 'sharing'],
  ['在吗', 'companionship'],
  ['晚安', 'companionship'],
  ['你生气了吗', ''],
  ['帮我写一个函数', ''],
  ['这个多少字？', ''],
  ['我不生气了', 'reconciliation'],
  ['我梦到你了', '']
];

for (const [text, expected] of cases) {
  assert.equal(
    _test.classifyUserInteraction(text),
    expected,
    'unexpected classification for: ' + text
  );
}

console.log('test-xinchao-classifier passed');
