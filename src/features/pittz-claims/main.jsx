/* global __PITTZ_CLAIMS_PREVIEW__ */
import {createRoot} from 'react-dom/client';
import {initApp} from '@multiversx/sdk-dapp/out/methods/initApp/initApp';
import {EnvironmentsEnum} from '@multiversx/sdk-dapp/out/types/enums.types';
import ClaimsPage from './ClaimsPage.jsx';
import {isolatedStorage} from './storage.js';
import './claims.css';

const root = createRoot(document.getElementById('root'));
if (!__PITTZ_CLAIMS_PREVIEW__) {
  root.render(<main className="claims-shell"><h1>Devnet preview is disabled.</h1></main>);
} else {
  initApp({
    storage: {getStorageCallback: () => isolatedStorage(sessionStorage)},
    dAppConfig: {
      environment: EnvironmentsEnum.devnet,
      providers: {walletConnect: {
        walletConnectV2Options: {metadata: {
          name: 'Pittz rewards · Devnet', description: 'Test-token claim rehearsal',
          url: window.location.origin, icons: [],
          redirect: {universal: window.location.origin + '/claims-devnet.html'},
        }},
        walletConnectV2ProjectId: '05f778b27cb238c8d234a60f23935297',
      }},
    },
  }).then(() => root.render(<ClaimsPage />)).catch(() => {
    root.render(<main className="claims-shell"><h1>Devnet connection unavailable</h1><p>Please reload later. If you approved a claim, check wallet history before trying again.</p></main>);
  });
}
