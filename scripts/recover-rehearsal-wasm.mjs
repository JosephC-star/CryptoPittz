// Recover exact already deployed test bytes. Never compiles, deploys or signs.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {REHEARSAL,verifyRehearsalWasm} from './build-large-rehearsal.mjs';
import {settlementRequest} from './check-cycle-settlement.mjs';
export async function recoverRehearsalWasm(read=settlementRequest){
 const url='https://devnet-api.multiversx.com/accounts/'+REHEARSAL.originalContract;
 const first=await read(url),last=await read(url);
 for(const account of [first,last])if(account.address!==REHEARSAL.originalContract||account.ownerAddress!==REHEARSAL.owner||account.codeHash!==REHEARSAL.codeHash||account.isUpgradeable!==false||account.isReadable!==true||account.isPayable!==false||account.isPayableBySmartContract!==false||typeof account.code!=='string'||! /^(?:[a-f0-9]{2})+$/.test(account.code))throw Error('Previously verified deployment changed.');
 if(first.code!==last.code)throw Error('Deployed bytecode changed during recovery.');
 const wasm=Buffer.from(first.code,'hex');verifyRehearsalWasm(wasm);return wasm;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('Usage: node scripts/recover-rehearsal-wasm.mjs NEW_WASM_FILE');
 const wasm=await recoverRehearsalWasm();await writeFile(process.argv[2],wasm,{flag:'wx',mode:0o600});console.log(JSON.stringify(verifyRehearsalWasm(wasm)));
}
