import test from 'node:test';
import assert from 'node:assert/strict';
import {wrappingQuote,EGLD_WRAPPER} from '../src/features/bonez-swap/wrapping.js';
import {fetchSwapQuote} from '../src/features/bonez-swap/quote.js';
import {transactionSpec,validateQuote,minimum,textHex,hex} from '../src/features/bonez-swap/validation.js';
import {getToken} from '../src/features/bonez-swap/tokens.js';
for(const [input,output] of [['EGLD','WEGLD-bd4d79'],['WEGLD-bd4d79','EGLD']]) {
 test(input+' conversion stays exact and uses the wrapper',async()=>{
  const amount='1234567890123456789';
  const q=await fetchSwapQuote(input,amount,()=>{throw Error('Unexpected aggregator request');},output);
  assert.equal(q.net_amount_out,amount);
  assert.equal(minimum(q,200),amount);
  const tx=transactionSpec({q,input,output,amount,slippage:50,address:'sender',created:1000},()=>'',1000);
  assert.equal(tx.receiver,EGLD_WRAPPER);
  assert.equal(tx.value,input==='EGLD'?amount:'0');
  assert.equal(tx.data,input==='EGLD'?'wrapEgld':'ESDTTransfer@'+textHex(input)+'@'+hex(amount)+'@'+textHex('unwrapEgld'));
  assert.throws(()=>validateQuote({...q,net_amount_out:'1'},input,amount,()=>'',output));
  assert.throws(()=>transactionSpec({q,input,output,amount,slippage:50,address:'sender',created:1000},()=>'',31001));
 });
}
test('invalid conversions and WTAO decimals',()=>{
 assert.throws(()=>wrappingQuote('EGLD','BONEZ-ff9a73','1'));
 assert.throws(()=>wrappingQuote('EGLD','WEGLD-bd4d79','0'));
 assert.equal(getToken('WTAO-4f5363').decimals,9);
});
