import { useSocketClient } from '@/hooks/useSocketClient';
import { useEffect, useRef } from 'react';
import type { ServerEventPayloads } from '@xordle/common';

export const useSocketClientEvent = <Action extends keyof ServerEventPayloads>(
    action: Action,
    handler: (payload: ServerEventPayloads[Action]) => void,
): void => {
    const client = useSocketClient();
    const handlerRef = useRef(handler);

    // Refresh the callback without replacing the subscription on each render.
    useEffect(() => {
        handlerRef.current = handler;
    }, [handler]);

    useEffect(() => {
        const listener = (payload: ServerEventPayloads[Action]) => handlerRef.current(payload);
        client.listen(action, listener);
        return () => client.removeListener(action, listener);
    }, [client, action]);
};
