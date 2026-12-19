import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWeeklyOperatorReview,validateWeeklyOperatorReview,requireOperatorAcknowledgement,bindOperatorPackage} from '../scripts/build-weekly-operator-review.mjs';
import {submitPublicationStep} from '../scripts/submit-reserve-publication.mjs';
import {operatorInputs,packageFixture} from './helpers/operator-review-fixture.mjs';

test('unconfigured source review does not invent a test-cycle date or transaction manifest',()=>{
 const pkg=buildWeeklyOperatorReview(operatorInputs(false));assert.equal(pkg.status,'needs-devnet-configuration');assert.equal(pkg.manifest,null);assert.equal(pkg.planSummary,null);assert.equal(pkg.publicationReady,false);assert.equal(validateWeeklyOperatorReview(pkg).reviewSha256,pkg.reviewSha256);
});
test('configured Devnet package binds the complete inputs, manifest and batch summary',()=>{
 const p=packageFixture();assert.equal(p.status,'needs-operator-acknowledgement');assert.equal(p.manifest.chainID,'D');assert.equal(p.manifest.source.kind,'operator-reviewed-evidence');assert.equal(p.planSummary.publicationCallCount,3);assert.equal(p.review.totals.walletTotalAtomic,'50000000');assert.equal(p.review.totals.positiveAmountWalletCount,2);assert.equal(p.publicationReady,false);assert.equal(p.eligibilityVerified,false);assert.equal('nonce' in p,false);
});
test('incomplete history, unsupported source markers and zero budget are rejected',()=>{
 for(const change of [x=>{x.evidence.nfts[0].evidence='unknown'},x=>{x.evidence.sourceCoverage.mode='read-only-pittz-coverage-review'},x=>{x.scenario.budgetAtomic='0'}]){const x=operatorInputs();change(x);assert.throws(()=>buildWeeklyOperatorReview(x));}
});
test('Mainnet, real token and unexpected configuration fields are rejected',()=>{
 for(const change of [{chainID:'1'},{token:'BONEZ-aabbcc'},{privateKey:'never accepted'},{expectedCodeHash:'wrong'}]){const x=operatorInputs();Object.assign(x.config,change);assert.throws(()=>buildWeeklyOperatorReview(x));}
});
test('tampered monetary outputs, source inputs or readiness flags cannot validate',()=>{
 for(const change of [p=>{p.manifest.allocations[0].amountAtomic='1'},p=>{p.review.wallets[0].amountAtomic='1'},p=>{p.inputs.evidence.nfts[0].rank=2},p=>{p.publicationReady=true}]){const p=packageFixture();change(p);assert.throws(()=>validateWeeklyOperatorReview(p));}
});
test('acknowledgement is exact-package, test-only and deployment bound',()=>{
 const p=packageFixture(),code=p.inputs.config.expectedCodeHash;
 for(const acceptance of [undefined,{reviewSha256:'0'.repeat(64),acknowledgeTestOnly:true},{reviewSha256:p.reviewSha256,acknowledgeTestOnly:false}])assert.throws(()=>requireOperatorAcknowledgement(p.manifest,{operatorPackage:p,operatorAcceptance:acceptance,expectedCodeHash:code}));
 const accepted=requireOperatorAcknowledgement(p.manifest,{operatorPackage:p,operatorAcceptance:{reviewSha256:p.reviewSha256,acknowledgeTestOnly:true},expectedCodeHash:code});assert.equal(accepted.reviewSha256,p.reviewSha256);
 assert.throws(()=>bindOperatorPackage(p.manifest,p,Buffer.alloc(32,8).toString('base64')));
 const other=structuredClone(p.manifest);other.cycle='100';assert.throws(()=>bindOperatorPackage(other,p,code));
});
test('single-step submission rejects a missing operator acceptance before any wallet work',async()=>{
 const p=packageFixture();let calls=0;
 await assert.rejects(()=>submitPublicationStep({manifest:p.manifest,journalPath:'not-written',expectedCodeHash:p.inputs.config.expectedCodeHash,operatorPackage:p,wallet:{review:async()=>{calls++;}},check:async()=>{calls++;}}),/acknowledge/);assert.equal(calls,0);
});

test('unrelated or secret-bearing fields cannot be retained inside source inputs',()=>{
 for(const change of [x=>{x.evidence.privateKey='not accepted'},x=>{x.evidence.nfts[0].signature='not accepted'},x=>{x.evidence.sourceCoverage.secret='not accepted'}]){const x=operatorInputs();change(x);assert.throws(()=>buildWeeklyOperatorReview(x),/Unexpected/);}
});

test('standalone handoff preview stays read-only and does not invent missing cycle dates',async()=>{
 const {renderWeeklyOperatorReview}=await import('../scripts/render-weekly-operator-review.mjs');const pkg=buildWeeklyOperatorReview(operatorInputs(false));const html=renderWeeklyOperatorReview(pkg);
 assert(html.includes('connect-src \'none\''));assert(html.includes('No publication manifest generated.'));assert(!html.includes('<script src='));assert(!html.includes('fetch('));assert(!html.includes('window.ethereum'));assert(html.includes('acknowledgement'));
});
