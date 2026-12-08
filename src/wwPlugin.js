/* wwEditor:start */
import './components/Configuration/SettingsEdit.vue';
import './components/Configuration/SettingsSummary.vue';
import './components/DataSource/SettingsEdit.vue';
import './components/DataSource/SettingsSummary.vue';
import './components/Branching/SettingsEdit.vue';
import './components/Branching/SettingsSummary.vue';
import './components/GlobalHeaders/SettingsEdit.vue';
import './components/GlobalHeaders/SettingsSummary.vue';
import './components/Functions/Login.vue';
import './components/Functions/SignUp.vue';
import './components/Functions/LoginProvider.vue';
import './components/Functions/StoreAuthToken.vue';
import './components/Functions/FetchUser.vue';

import DevApi from './api/developer.class';
import MetaApi from './api/metadata.class';
/* wwEditor:end */

const ACCESS_COOKIE_NAME = 'ww-auth-access-token';
const PENDING_PROVIDER_LOGIN = 'ww-auth-xano-provider-login';

export default {
    xanoManager: null,
    /*=============================================m_ÔÔ_m=============================================\
        Plugin API
    \================================================================================================*/
    async _onLoad(settings) {
        /* wwEditor:start */
        // Only the previous management editor receives private authoring settings.
        if (settings.privateData) await this.initManager(settings);
        /* wwEditor:end */
    },
    async _initAuth() {
        const { pendingLogin, callback } = readProviderLogin();
        // A completed preview sign-in replaces any expired previous app session.
        if (callback && pendingLogin) return this.continueLoginProvider(pendingLogin, callback);
        const cookies = window.vm.config.globalProperties.$cookie;
        let accessToken = cookies.getCookie(ACCESS_COOKIE_NAME);
        /* wwEditor:start */
        if (!accessToken && wwLib.editor?.previewAuthStorage) {
            accessToken = await wwLib.editor.previewAuthStorage.read();
            if (accessToken) cookies.setCookie(ACCESS_COOKIE_NAME, accessToken, { secure: true });
        }
        /* wwEditor:end */
        wwLib.wwVariable.updateValue(`${this.id}-accessToken`, accessToken);
        if (accessToken) {
            await this.fetchUser();
            wwLib.wwPlugins.xano?.xanoClient?.setAuthToken(accessToken);
            wwLib.wwPlugins.xano?.xanoClient?.setRealtimeAuthToken(accessToken);
            wwLib.wwPlugins.xano?.xanoClient?.realtimeReconnect();
        }
        if (pendingLogin) await this.continueLoginProvider(pendingLogin);
    },
    /*=============================================m_ÔÔ_m=============================================\
        Editor API
    \================================================================================================*/
    /* wwEditor:start */
    async initManager(settings) {
        this.xanoManager = this.createManager(settings);
        try {
            await this.xanoManager.init();
        } catch (error) {
            wwLib.wwNotification.open({
                text: 'Failed to init Xano Auth, please ensure your API key has the permission required.',
                color: 'red',
            });
            wwLib.wwLog.error(error);
            throw error;
        }
    },
    createManager(settings) {
        const XanoManager = settings.privateData.metaApiKey ? MetaApi : DevApi;
        return new XanoManager(
            settings.privateData.metaApiKey || settings.privateData.apiKey,
            settings.privateData.instanceId,
            settings.privateData.workspaceId,
            getCurrentBranch(),
            settings.publicData.customDomain
        );
    },
    updateBranch() {
        this.xanoManager.changeBranch(getCurrentBranch());
    },
    /* wwEditor:end */
    /*=============================================m_ÔÔ_m=============================================\
        Xano Auth API
    \================================================================================================*/
    storeToken(accessToken) {
        window.vm.config.globalProperties.$cookie.setCookie(ACCESS_COOKIE_NAME, accessToken, {
            expire: '1y',
            secure: true,
        });
        wwLib.wwVariable.updateValue(`${this.id}-accessToken`, accessToken);
        wwLib.wwPlugins.xano?.xanoClient?.setAuthToken(accessToken);
        wwLib.wwPlugins.xano?.xanoClient?.setRealtimeAuthToken(accessToken);
        wwLib.wwPlugins.xano?.xanoClient?.realtimeReconnect();
        /* wwEditor:start */
        return wwLib.editor?.previewAuthStorage?.save(accessToken);
        /* wwEditor:end */
    },
    removeToken() {
        window.vm.config.globalProperties.$cookie.removeCookie(ACCESS_COOKIE_NAME);
        wwLib.wwVariable.updateValue(`${this.id}-accessToken`, null);
        wwLib.wwPlugins.xano?.xanoClient?.setAuthToken(null);
        wwLib.wwPlugins.xano?.xanoClient?.setRealtimeAuthToken(null);
        wwLib.wwPlugins.xano?.xanoClient?.realtimeReconnect();
        /* wwEditor:start */
        return wwLib.editor?.previewAuthStorage?.clear();
        /* wwEditor:end */
    },
    async fetchUser({ headers, withCredentials = false } = {}) {
        const { getMeEndpoint } = this.settings.publicData;
        const authToken = wwLib.wwVariable.getValue(`${this.id}-accessToken`);

        if (!getMeEndpoint) throw new Error('No API Group Base URL defined.');

        try {
            const { data: user } = await this.request(getMeEndpoint, {
                headers: buildXanoHeaders({ authToken }, headers),
                withCredentials,
            });
            wwLib.wwVariable.updateValue(`${this.id}-user`, user);
            wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, true);
            return user;
        } catch (err) {
            await this.logout();
            throw err;
        }
    },
    async login({ headers, withCredentials = false, parameters = null, body = null, email = null, password = null }) {
        const { loginEndpoint } = this.settings.publicData;

        if (!loginEndpoint) throw new Error('No API Group Base URL defined.');

        // support old email + password fixed parameters
        const data = body || { email, password };

        try {
            const {
                data: { authToken },
            } = await await this.request(loginEndpoint, {
                method: 'post',
                data,
                params: parameters,
                headers: buildXanoHeaders({}, headers),
                withCredentials,
            });
            await this.storeToken(authToken);
            return await this.fetchUser();
        } catch (err) {
            await this.logout();
            throw err;
        }
    },
    async loginProvider({ headers, withCredentials = false, provider: providerName, type, redirectPage }) {
        const provider = this.settings.publicData.socialProviders?.[providerName];
        if (!provider) return;
        const redirectUrl = providerReturnUrl(redirectPage);
        try {
            const endpoint = resolveOauthInitEndpoint(provider.name);

            const result = await this.request(`${provider.api}/oauth/${provider.name.split('-')[0]}/${endpoint}`, {
                params: {
                    redirect_uri: redirectUrl,
                },
                headers: buildXanoHeaders({}, headers),
            });
            const pending = { provider, type, redirectUrl, headers: buildXanoHeaders({}, headers), withCredentials };
            writeProviderLogin(pending);
            window.open(parseAuthUrl(provider.name, result.data), '_self');
        } catch (err) {
            writeProviderLogin(null);
            await this.logout();
            throw err;
        }
    },
    async continueLoginProvider({ headers, withCredentials = false, provider, type, redirectUrl }, callback) {
        try {
            const query = callback
                ? Object.fromEntries(new URL(callback).searchParams)
                : wwLib.globalContext.browser.query;
            const codePayload = parseAuthCode(query);
            if (!codePayload) throw new Error('No code provided for social login');

            const result = await this.request(`${provider.api}/oauth/${provider.name.split('-')[0]}/${type}`, {
                params: {
                    ...codePayload,
                    redirect_uri: redirectUrl,
                },
                headers,
                withCredentials,
            });
            writeProviderLogin(null);
            await this.storeToken(parseAuthToken(provider.name, result.data));
            return await this.fetchUser();
        } catch (error) {
            writeProviderLogin(null);
            throw error;
        }
    },
    async signUp({ headers, withCredentials = false, body, parameters, email, password, name }) {
        const { signupEndpoint } = this.settings.publicData;

        if (!signupEndpoint) throw new Error('No API Group Base URL defined.');

        // support old email + password fixed parameters
        const data = body || { email, password, name };

        try {
            const {
                data: { authToken },
            } = await this.request(signupEndpoint, {
                method: 'post',
                data,
                params: parameters,
                headers: buildXanoHeaders({}, headers),
                withCredentials,
            });
            await this.storeToken(authToken);
            return await this.fetchUser();
        } catch (err) {
            await this.logout();
            throw err;
        }
    },
    logout() {
        const cleared = this.removeToken();
        wwLib.wwVariable.updateValue(`${this.id}-user`, null);
        wwLib.wwVariable.updateValue(`${this.id}-isAuthenticated`, false);
        return cleared;
    },
    storeAuthToken({ authToken }) {
        return this.storeToken(authToken);
    },
    async request(to, config) {
        config.url = this.resolveUrl(to);
        config.withCredentials = this.settings.publicData.withCredentials || config.withCredentials;
        return axios(config);
    },
    resolveUrl(url) {
        if (!url) return null;
        const _url = new URL(url);
        _url.hostname = this.settings.publicData.customDomain || this.settings.publicData.domain || _url.hostname;

        return _url.href;
    },
};

function resolveOauthInitEndpoint(provider) {
    switch (provider) {
        case 'twitter-oauth':
            return 'request_token';
        default:
            return 'init';
    }
}

function providerReturnUrl(pageId) {
    /* wwEditor:start */
    if (wwLib.editor?.isolatedCanvas) {
        if (!wwLib.editor.previewAuthReturn)
            throw new Error('Open the app preview in a new tab to sign in with this provider.');
        return wwLib.editor.previewAuthReturn('signin', pageId);
    }
    /* wwEditor:end */
    return wwLib.manager
        ? `${window.location.origin}/${pageId}`
        : `${window.location.origin}${wwLib.wwPageHelper.getPagePath(pageId)}`;
}

function readProviderLogin() {
    /* wwEditor:start */
    if (wwLib.editor?.previewAuthReturn) {
        const saved = window.sessionStorage.getItem(PENDING_PROVIDER_LOGIN);
        window.sessionStorage.removeItem(PENDING_PROVIDER_LOGIN);
        const callback = saved && wwLib.editor.takePreviewAuthResponse();
        return callback ? { pendingLogin: JSON.parse(saved), callback } : {};
    }
    /* wwEditor:end */
    return { pendingLogin: window.vm.config.globalProperties.$cookie.getCookie(PENDING_PROVIDER_LOGIN) };
}

function writeProviderLogin(pending) {
    /* wwEditor:start */
    // Each preview tab pairs the callback with its own provider request.
    if (wwLib.editor?.previewAuthReturn) {
        if (pending) window.sessionStorage.setItem(PENDING_PROVIDER_LOGIN, JSON.stringify(pending));
        else window.sessionStorage.removeItem(PENDING_PROVIDER_LOGIN);
        return;
    }
    /* wwEditor:end */
    const cookies = window.vm.config.globalProperties.$cookie;
    if (pending) cookies.setCookie(PENDING_PROVIDER_LOGIN, pending);
    else cookies.removeCookie(PENDING_PROVIDER_LOGIN);
}

function parseAuthCode(query) {
    if (query.code) return { code: query.code };
    else if (query.oauth_token) return { oauth_token: query.oauth_token };
    else if (query.oauth_verifier) return { oauth_verifier: query.oauth_verifier };
    else return null;
}
function parseAuthToken(provider, data) {
    switch (provider) {
        case 'twitter-oauth':
            return data.authToken;
        default:
            return data.token;
    }
}
function parseAuthUrl(provider, data) {
    switch (provider) {
        case 'github-oauth':
            return data.github_authurl;
        case 'facebook-oauth':
            return data.facebook_authurl;
        case 'linkedin-oauth':
            return data;
        default:
            return data.authUrl;
    }
}
function getCurrentDataSource() {
    const settings = wwLib.wwPlugins.xanoAuth.settings;
    switch (wwLib.globalContext.browser.environment) {
        case 'editor':
            return settings.publicData.xDataSourceEditor;
        case 'preview':
            return settings.publicData.xDataSourceProd;
        case 'staging':
            return settings.publicData.xDataSourceStaging;
        case 'production':
            return settings.publicData.xDataSourceProd;
        default:
            return null;
    }
}

function getCurrentBranch() {
    const settings = wwLib.wwPlugins.xanoAuth.settings;
    switch (wwLib.globalContext.browser.environment) {
        case 'editor':
            return settings.publicData.xBranchEditor;
        case 'preview':
            return settings.publicData.xBranchProd;
        case 'staging':
            return settings.publicData.xBranchStaging;
        case 'production':
            return settings.publicData.xBranchProd;
        default:
            return null;
    }
}

function getGlobalHeaders() {
    return wwLib.wwFormula.getValue(wwLib.wwPlugins.xanoAuth.settings.publicData.globalHeaders);
}

function buildXanoHeaders(
    {
        xDataSource = getCurrentDataSource(),
        xBranch = getCurrentBranch(),
        authToken,
        dataType,
        globalHeaders = getGlobalHeaders(),
    },
    customHeaders = []
) {
    return {
        ...(xDataSource ? { 'X-Data-Source': xDataSource } : {}),
        ...(xBranch ? { 'X-Branch': xBranch } : {}),
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(dataType ? { 'Content-Type': dataType } : {}),
        ...(Array.isArray(globalHeaders) ? globalHeaders : [])
            .filter(header => !!header && !!header.key)
            .reduce((curr, next) => ({ ...curr, [next.key]: next.value }), {}),
        ...(Array.isArray(customHeaders) ? customHeaders : [])
            .filter(header => !!header && !!header.key)
            .reduce((curr, next) => ({ ...curr, [next.key]: next.value }), {}),
    };
}
