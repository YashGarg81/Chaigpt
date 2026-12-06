"use client";

import { AppSidebar } from "@/features/conversation/components/app-sidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { usePathname } from "next/navigation";

/** Persistent navigation and content layout for signed-in app routes. */
export function ChatShell({
  children,
  defaultOpen,
}: {
  children: React.ReactNode;
  defaultOpen: boolean;
}) {
  const isChat = usePathname().startsWith("/c/");

  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <AppSidebar />
      <SidebarInset className="h-dvh min-w-0">
        <a
          href="#app-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-background focus:p-3"
        >
          Skip to content
        </a>
        <SidebarTrigger
          id="app-sidebar-trigger"
          aria-label="Open navigation"
          className={isChat ? "absolute top-1.5 left-2 z-10 size-11 md:hidden" : "mx-2 my-1 size-11 md:hidden"}
        />
        <div
          id="app-content"
          tabIndex={-1}
          className={isChat ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-auto"}
        >
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
