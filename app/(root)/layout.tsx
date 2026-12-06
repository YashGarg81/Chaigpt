import { onBoard } from '@/features/auth/action/onboard';
import { ChatShell } from '@/features/conversation/components/chat-shell';
import { auth } from '@clerk/nextjs/server'
import { cookies } from 'next/headers'
import React from 'react'

/**
 * Authenticated app layout — protects routes, syncs user to DB, and wraps content in `ChatShell`.
 */
const RootGrouplayout = async ({ children }: { children: React.ReactNode }) => {

    await auth.protect();
    await onBoard();
    const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";

    return (
        <ChatShell defaultOpen={sidebarOpen}>
            {children}
        </ChatShell>
    )
}

export default RootGrouplayout
