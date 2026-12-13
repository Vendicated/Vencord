/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ExpandableSection } from "@components/ExpandableCard";
import { Heading } from "@components/Heading";
import { Span } from "@components/Span";
import { cl } from "@plugins/showHiddenChannels";
import { classes } from "@utils/misc";
import type { Channel, FluxStore } from "@vencord/discord-types";
import { findByCodeLazy, findComponentByCodeLazy, findStoreLazy } from "@webpack";
import { useCallback, useStateFromStores } from "@webpack/common";
import type { ComponentType, PropsWithChildren } from "react";

interface SubscriptionListing {
    id: string;
}

interface SubscriptionGroupListing {
    id: string;
    subscription_listings_ids: string[];
}

interface TierCardProps {
    guildId: string;
    listingId: string;
    groupListingId: string;
    analyticsLocation: string;
}

const GatedChannelStore = findStoreLazy("GatedChannelStore") as FluxStore & {
    isChannelGated(guildId: string, channelId: string): boolean;
};

const GuildRoleSubscriptionsStore = findStoreLazy("GuildRoleSubscriptionsStore") as FluxStore & {
    getSubscriptionGroupListingsForGuild(guildId: string): SubscriptionGroupListing[];
};

const useListingsUnlockingChannel = findByCodeLazy(".isViewingServerShop(", ".permissionOverwrites[") as
    (target: { guildId: string; channelId: string; }) => SubscriptionListing[];

type ListingsFetchProviderProps = PropsWithChildren<{ guildId: string; }>;

const ListingsFetchProvider = findComponentByCodeLazy("getSubscriptionGroupListingsForGuildFetchState", "fetchGroupListingsForGuild:") as
    ComponentType<ListingsFetchProviderProps>;

const TierCard = findComponentByCodeLazy("isCheckingTrialEligibility", "groupListingId:") as ComponentType<TierCardProps>;

function useIsPaidChannel(channel: Channel) {
    return useStateFromStores(
        [GatedChannelStore],
        () => channel.isRoleSubscriptionTemplatePreviewChannel()
            || GatedChannelStore.isChannelGated(channel.guild_id, channel.id),
        [channel.id]
    );
}

export function PaidChannelBadge({ channel }: { channel: Channel; }) {
    const isPaid = useIsPaidChannel(channel);
    if (!isPaid) {
        return null;
    }

    return (
        <Span size="xs" weight="semibold" defaultColor={false} className={classes(cl("tag"), cl("paid-tag"))}>
            Unlockable with a paid server subscription
        </Span>
    );
}

function useTiers(channel: Channel) {
    const listings = useListingsUnlockingChannel({ guildId: channel.guild_id, channelId: channel.id });
    const groupListings = useStateFromStores(
        [GuildRoleSubscriptionsStore],
        () => GuildRoleSubscriptionsStore.getSubscriptionGroupListingsForGuild(channel.guild_id),
        [channel.guild_id]
    );

    return listings.flatMap(listing => {
        const groupListing = groupListings.find(group => group.subscription_listings_ids.includes(listing.id));
        if (groupListing == null) {
            return [];
        }

        return [{ listingId: listing.id, groupListingId: groupListing.id }];
    });
}

function TierCards({ channel }: { channel: Channel; }) {
    const tiers = useTiers(channel);

    return (
        <div className={cl("tiers")}>
            {tiers.map(({ listingId, groupListingId }) => (
                <div key={listingId} className={cl("tier")}>
                    <TierCard
                        guildId={channel.guild_id}
                        listingId={listingId}
                        groupListingId={groupListingId}
                        analyticsLocation="Role Subscription Gated Channel"
                    />
                </div>
            ))}
        </div>
    );
}

function CollapsibleTiers({ channel }: { channel: Channel; }) {
    const tiers = useTiers(channel);

    const renderTierCards = useCallback(() => <TierCards channel={channel} />, [channel]);

    if (tiers.length === 0) {
        return null;
    }

    return (
        <ExpandableSection key={channel.id} className={cl("subscription")} renderContent={renderTierCards}>
            <Heading tag="h2" size="md" weight="semibold" className={cl("section-title")}>Subscription tiers</Heading>
        </ExpandableSection>
    );
}

export function SubscriptionTiers({ channel }: { channel: Channel; }) {
    const isPaid = useIsPaidChannel(channel);

    // Template previews don't have real tiers to subscribe to
    if (!isPaid || channel.isRoleSubscriptionTemplatePreviewChannel()) {
        return null;
    }

    return (
        <ListingsFetchProvider guildId={channel.guild_id}>
            <CollapsibleTiers channel={channel} />
        </ListingsFetchProvider>
    );
}
