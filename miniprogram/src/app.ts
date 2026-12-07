import { configureMiniappRuntime, loadMiniappDisplayFont } from './core/index';
import { MINIAPP_API_BASE } from './config';

App({
    onLaunch() {
        configureMiniappRuntime(wx, { apiBase: MINIAPP_API_BASE });
        void loadMiniappDisplayFont();
    },
});
