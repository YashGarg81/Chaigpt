"use server";

import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { resolveDefaultModel } from "@/features/conversation/utils/default-model";


/**
 * Server action that creates a new conversation titled "New Chat".
 *
 * @returns The ID of the newly created conversation.
 */
export async function startNewChat(){
    const user = await requireUser();

    const conversation = await prisma.conversation.create({
        data:{
            userId:user.id,
            title:"New Chat",
            model: resolveDefaultModel(user.defaultModel),
        }
    });

    return conversation.id;
}
