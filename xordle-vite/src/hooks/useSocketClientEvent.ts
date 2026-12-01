import { useSocketClient } from '@/hooks/useSocketClient';
import { useEffect, useRef } from 'react';
import type { SocketAction } from '@xordle/common';

export const useSocketClientEvent = (action: SocketAction, handler: (payload: any) => void): void => {
    const client = useSocketClient();
    const handlerRef = useRef(handler);

    // Refresh the callback without replacing the subscription on each render.
    useEffect(() => {
        handlerRef.current = handler;
    }, [handler]);

    useEffect(() => {
        const listener = (payload: any) => handlerRef.current(payload);
        client.listen(action, listener);
        return () => client.removeListener(action, listener);
    }, [client, action]);
};
