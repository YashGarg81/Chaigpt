"use server";

import { currentUser } from "@clerk/nextjs/server";
import { prisma } from "@/lib/db";

/**
 * Syncs the signed-in Clerk user into the local Prisma `User` table (upsert).
 *
 * @returns The created or updated Prisma user record.
 * @throws {Error} When no Clerk session is present.
 */
export async function onBoard() {
    const clerkUser = await currentUser();

    if (!clerkUser) {
        throw new Error("Unauthorized")
    }

    // L6: prefer Clerk's primary email, not just the first address on the
    // account (which may be an unverified alias).
    const email =
        clerkUser.emailAddresses.find(
            (address) =>
                address.id === clerkUser.primaryEmailAddressId &&
                address.verification?.status === "verified"
        )?.emailAddress ??
        clerkUser.emailAddresses.find((address) => address.id === clerkUser.primaryEmailAddressId)
            ?.emailAddress ??
        clerkUser.emailAddresses[0]?.emailAddress ??
        null;

    return prisma.user.upsert({
        where: { clerkId: clerkUser.id },
        create: {
            clerkId: clerkUser.id,
            email,
            firstName: clerkUser.firstName,
            lastName: clerkUser.lastName,
            imageUrl: clerkUser.imageUrl
        },
        // Only sync provider-owned identity fields. Names are user-editable in
        // the app profile, so overwriting them here would silently revert edits
        // on the next navigation.
        update: {
            ...(email ? { email } : {}),
            imageUrl: clerkUser.imageUrl
        }
    })
}