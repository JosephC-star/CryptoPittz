// Browser orchestration: each submit requires an explicit user action.
export function createPublisherClient({request,wallet,stopStore}) {
  let review=null,busy=false;
  return {
    async review(options={}){
      if(busy||stopStore.getItem('attempt'))throw Error('An earlier attempt needs reconciliation.');
      const remote=await request('/api/review',options);
      if(!remote.call){review=null;return remote;}
      const local=await wallet.review(remote.call,remote);
      if(remote.expectedNonce!==undefined&&local.nonce!==remote.expectedNonce)throw Error('Wallet nonce changed. Review again before signing.');
      review={...remote,local};return {...remote,nonce:local.nonce,spec:local.spec};
    },
    async reviewRetry(options={}){
      if(busy)throw Error('Wait for the current attempt.');
      busy=true;review=null;try{
        const remote=await request('/api/retry-review',options),local=await wallet.review(remote.call,remote);
        if(local.nonce!==remote.expectedNonce)throw Error('Wallet nonce changed. Recover the original receipt instead.');
        review={...remote,local};return {...remote,nonce:local.nonce,spec:local.spec,retry:true};
      }finally{busy=false;}
    },
    async submit(){
      if(busy||!review||(stopStore.getItem('attempt')&&!review.retry))throw Error('Review again or reconcile the previous attempt.');
      busy=true;
      try{
        const r=review;
        await wallet.recheck(r.local,r.call);
        // Persist before the journal request, covering a lost acknowledgement too.
        stopStore.setItem('attempt','uncertain');
        await request('/api/prepare',{ticket:r.ticket,nonce:r.local.nonce});
        const signed=await wallet.sign(r.local);
        await wallet.validateSigned(signed,r.local,r.call);
        await wallet.recheck(r.local,r.call);
        await request('/api/before-send',{ticket:r.ticket});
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
