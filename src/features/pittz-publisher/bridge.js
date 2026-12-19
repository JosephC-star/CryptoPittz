// Browser orchestration: each submit requires an explicit user action.
export function createPublisherClient({request,wallet,stopStore,onProgress=()=>{}}) {
  let review=null,busy=false;
  return {
    async review(options={}){
      if(busy||stopStore.getItem('attempt'))throw Error('An earlier attempt needs reconciliation.');
      onProgress('Checking contract state and wallet allocations…');
      const remote=await request('/api/review',options);
      if(!remote.call){review=null;return remote;}
      onProgress('Checking wallet nonce, protection and gas…');
      const local=await wallet.review(remote.call,remote);
      if(remote.expectedNonce!==undefined&&local.nonce!==remote.expectedNonce)throw Error('Wallet nonce changed. Review again before signing.');
      review={...remote,local};return {...remote,nonce:local.nonce,spec:local.spec,expiresAt:Math.min(remote.expiresAt??Infinity,(local.created??Date.now())+180000)};
    },
    async reviewRetry(options={}){
      if(busy)throw Error('Wait for the current attempt.');
      busy=true;review=null;try{
        const remote=await request('/api/retry-review',options),local=await wallet.review(remote.call,remote);
        if(local.nonce!==remote.expectedNonce)throw Error('Wallet nonce changed. Recover the original receipt instead.');
        review={...remote,local};return {...remote,nonce:local.nonce,spec:local.spec,retry:true,expiresAt:Math.min(remote.expiresAt??Infinity,(local.created??Date.now())+180000)};
      }finally{busy=false;}
    },
    async submit(){
      if(busy||!review||(stopStore.getItem('attempt')&&!review.retry))throw Error('Review again or reconcile the previous attempt.');
      busy=true;
      try{
        const r=review;
        onProgress('Rechecking wallet before preparation…');
        await wallet.recheck(r.local,r.call);
        // Persist before the journal request, covering a lost acknowledgement too.
        stopStore.setItem('attempt','uncertain');
        onProgress('Verifying allocations and recording the attempt before signing…');
        const prepared=await request('/api/prepare',{ticket:r.ticket,nonce:r.local.nonce});
        if(prepared.renewWalletReview){
          onProgress('Refreshing the wallet review after preparation…');
          const renewed=await wallet.renew(r.local,r.call);
          if(renewed.nonce!==r.local.nonce||JSON.stringify(renewed.spec)!==JSON.stringify(r.local.spec))throw Error('Prepared wallet nonce or transaction changed.');
          r.local=renewed;
        }
        onProgress('Open xPortal now and approve this transaction.');
        const signed=await wallet.sign(r.local);
        await wallet.validateSigned(signed,r.local,r.call);
        await wallet.recheck(r.local,r.call);
        onProgress('Signature received. Verifying contract state before sending…');
        await request('/api/before-send',{ticket:r.ticket});
        // State scans can take time: repeat nonce/protection/gas and signed-payload
        // checks after the server grant, immediately before the single send.
        await wallet.recheck(r.local,r.call);
        await wallet.validateSigned(signed,r.local,r.call);
        const hash=await wallet.send(signed);
        if(!/^[a-f0-9]{64}$/.test(hash||''))throw Error('Submission outcome is uncertain.');
        stopStore.setItem('attempt',hash);
        await request('/api/attach',{txHash:hash});return hash;
      }finally{review=null;busy=false;}
    },
    async reconcile(){
      if(busy)throw Error('Wait for the current attempt.');
      busy=true;try{
        const h=stopStore.getItem('attempt');
        if(h&&h!=='uncertain')await request('/api/attach',{txHash:h});
        const result=await request('/api/reconcile',{});
        if(result.status==='idle'&&!result.active)stopStore.removeItem('attempt');
        return result;
      }finally{busy=false;}
    },
  };
}
