import React from 'react';
import ReactDOM from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import './index.css';
import App from './App';
import authConfig from './authConfig';
import reportWebVitals from './reportWebVitals';

console.log('[Auth Config]', {
  userPoolId:       authConfig.Auth.Cognito.userPoolId,
  userPoolClientId: authConfig.Auth.Cognito.userPoolClientId,
  domain:           authConfig.Auth.Cognito.loginWith.oauth.domain,
  redirectSignIn:   authConfig.Auth.Cognito.loginWith.oauth.redirectSignIn,
  redirectSignOut:  authConfig.Auth.Cognito.loginWith.oauth.redirectSignOut,
});

Amplify.configure(authConfig);

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

reportWebVitals();
