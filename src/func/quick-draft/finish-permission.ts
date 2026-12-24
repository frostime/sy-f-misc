export type DraftWritePermission = 'allowed' | 'disabled' | 'unavailable';

type PermissionMessage =
    | { type: 'check'; id: string }
    | { type: 'result'; id: string; enabled: boolean };

const channelName = (pluginName: string) => `${pluginName}/quick-draft/finish-permission`;

// The main window owns the live Enable setting. A draft window can open before
// that setting reaches disk, and older hosts don't propagate storage changes.
export function answerDraftWritePermission(
    pluginName: string,
    isEnabled: () => boolean,
    isReady: () => boolean = () => true
): () => void {
    const channel = new BroadcastChannel(channelName(pluginName));
    channel.onmessage = ({ data }: MessageEvent<PermissionMessage>) => {
        if (data?.type !== 'check' || !isReady()) return;
        channel.postMessage({ type: 'result', id: data.id, enabled: isEnabled() } satisfies PermissionMessage);
    };
    return () => channel.close();
}

export async function requestDraftWritePermission(pluginName: string): Promise<DraftWritePermission> {
    const channel = new BroadcastChannel(channelName(pluginName));
    const id = crypto.randomUUID();
    return new Promise(resolve => {
        const settle = (permission: DraftWritePermission) => {
            clearTimeout(timeout);
            channel.close();
            resolve(permission);
        };
        const timeout = setTimeout(() => settle('unavailable'), 1000);
        channel.onmessage = ({ data }: MessageEvent<PermissionMessage>) => {
            if (data?.type !== 'result' || data.id !== id) return;
            settle(data.enabled === true ? 'allowed' : 'disabled');
        };
        channel.postMessage({ type: 'check', id } satisfies PermissionMessage);
    });
}
