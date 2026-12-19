// Offline draft allocation report. No network requests, publishing calls or signing.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {reviewEligibility} from './claim-only-eligibility.mjs';
import {allocate,WEIGHTS,TIERS,RESERVE} from '../public/staking-preview/model.js';
import {decodeAddress} from './prepare-devnet-claim.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
export function buildAllocationReview(evidence,inventory,scenario){
  if(!scenario || Object.keys(scenario).some(k=>!['schemaVersion','mode','budgetAtomic','units'].includes(k)) || scenario.schemaVersion!==1 || scenario.mode!=='read-only-allocation-scenario' || scenario.units!=='illustrative-six-decimal-atoms' || typeof scenario.budgetAtomic!=='string' || !/^[1-9]\d{0,13}$/.test(scenario.budgetAtomic) || BigInt(scenario.budgetAtomic)>RESERVE)throw Error('Explicit read-only scenario with a positive six-decimal illustrative budget required.');
  const eligibility=reviewEligibility(evidence,inventory),budget=BigInt(scenario.budgetAtomic);
  const base={schemaVersion:1,mode:'read-only-draft-allocation-review',publicationReady:false,eligibilityVerified:false,
    cutoff:evidence.cutoff,scenario:{...scenario},
    sourceDigests:{encoding:'SHA256 of JSON.stringify input objects; CLI also includes exact source-file hashes',evidenceSha256:sha(JSON.stringify(evidence)),inventorySha256:sha(JSON.stringify(inventory)),scenarioSha256:sha(JSON.stringify(scenario))},
    assumptions:{policy:'Existing draft relative weights; no schedule generation',tierWeights:TIERS.map((tier,i)=>({tier,weight:WEIGHTS[i]})),viceMultiplier:'6/5',denominator:'eligible NFT weights only',rounding:'largest remainder per NFT; deterministic NFT identity tie-break; then sum by wallet',snapshotRule:'48 elapsed hours of continuous same-wallet ownership; listed and contract-held excluded; later transfers do not move snapshot entitlement'},
    coverage:eligibility.coverage,counts:eligibility.counts,
    ...(eligibility.sourcePolicy?{sourcePolicy:eligibility.sourcePolicy,sourceLimitations:['Official public indexes may share upstream data; independent chain completeness is not claimed.','Listing coverage is canonical OOX/XOXNO plus universal contract-custody exclusion.']}:{}),
    publicationBlockers:['Historical custody/listing anchors and venue coverage still need independent reconciliation.','A public transfer index alone is not a complete finalized-chain proof.','Tier weights, eligible-only denominator, production token units and weekly budgets require final confirmation.','This illustrative budget is not a production emission amount; no launch date or schedule is selected.'],
  };
  if(eligibility.status!=='replayed')return {...base,status:'blocked-evidence',unresolved:eligibility.unresolved};
  const unresolved=[];
  for(const row of eligibility.rows){
    try{
      const address=decodeAddress(row.wallet);
      if(row.eligible&&address.subarray(0,8).every(b=>b===0))unresolved.push({id:row.id,reason:'Eligible wallet is a contract address'});
    }catch{unresolved.push({id:row.id,reason:'Wallet checksum/address cannot be verified'});}
  }
  if(unresolved.length)return {...base,status:'blocked-addresses',unresolved};
  const holdings=eligibility.rows.map(row=>{const [collection,nonce]=row.id.split(':');return {...row,collection,nonce:Number(nonce),listed:['Listed','Contract custody'].includes(row.reason)};});
  const allocation=allocate(budget,Date.parse(evidence.cutoff),holdings);
  const byId=new Map(eligibility.rows.map(r=>[r.id,r]));
  const walletMap=new Map();
  const rows=allocation.rows.map(row=>{
    const reviewed=byId.get(row.id),eligible=reviewed.eligible;
    if((row.status==='Eligible')!==eligible)throw Error('Eligibility and allocation model disagree.');
    if(!walletMap.has(row.wallet))walletMap.set(row.wallet,{wallet:row.wallet,eligibleNFTs:0,excludedNFTs:0,amountAtomic:'0',exclusions:{}});
    const wallet=walletMap.get(row.wallet);
    if(eligible)wallet.eligibleNFTs++;else{wallet.excludedNFTs++;wallet.exclusions[reviewed.reason]=(wallet.exclusions[reviewed.reason]||0)+1;}
    wallet.amountAtomic=String(BigInt(wallet.amountAtomic)+row.amount);
    return {id:row.id,collection:row.collection,nonce:row.nonce,rank:row.rank,tier:TIERS[row.tier],wallet:row.wallet,eligible,reason:reviewed.reason,heldSince:new Date(reviewed.heldSince).toISOString(),weightUnits:String(row.weight),amountAtomic:String(row.amount)};
  });
  const wallets=[...walletMap.values()].sort((a,b)=>a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0);
  const walletTotal=wallets.reduce((sum,w)=>sum+BigInt(w.amountAtomic),0n);
  const nftTotal=rows.reduce((sum,r)=>sum+BigInt(r.amountAtomic),0n);
  if(walletTotal!==nftTotal || walletTotal+allocation.unallocated!==budget)throw Error('NFT/wallet/budget totals do not reconcile.');
  const noEligible=!(eligibility.counts.Eligible>0);
  return {...base,status:noEligible?'blocked-zero-eligible':'draft-calculated',unresolved:[],
    publicationBlockers:noEligible?[...base.publicationBlockers,'No eligible NFTs: zero-eligible handling must be decided; the budget was not reassigned.']:base.publicationBlockers,
    totals:{budgetAtomic:String(budget),nftTotalAtomic:String(nftTotal),walletTotalAtomic:String(walletTotal),unallocatedAtomic:String(allocation.unallocated),walletCount:wallets.length,eligibleWalletCount:wallets.filter(w=>w.eligibleNFTs>0).length,positiveAmountWalletCount:wallets.filter(w=>BigInt(w.amountAtomic)>0n).length,zeroRoundedEligibleWalletCount:wallets.filter(w=>w.eligibleNFTs>0&&w.amountAtomic==='0').length},rows,wallets};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==5)throw Error('Usage: node scripts/build-allocation-review.mjs EVIDENCE.json INVENTORY.json SCENARIO.json');
  const bytes=await Promise.all(process.argv.slice(2).map(p=>readFile(p,'utf8')));
  const result=buildAllocationReview(...bytes.map(b=>JSON.parse(b)));
  result.sourceFileSha256={evidence:sha(bytes[0]),inventory:sha(bytes[1]),scenario:sha(bytes[2])};
  console.log(JSON.stringify(result,null,2));if(result.status!=='draft-calculated')process.exitCode=1;
}
