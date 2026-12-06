import {
  rootServer,
  RootApiException,
  ErrorCodeType,
  RootGuidConverter,
  RootGuidType,
  RootBotStartState,
  Community,
  CommunityMember,
  CommunityRole,
  CommunityEvent,
  CommunityJoinedEvent,
  CommunityMemberGetRequest,
  CommunityMemberRoleAddRequest,
  CommunityRoleGuid,
  UserGuid,
  ChannelGuid,
  MessageType,
  ChannelMessageEvent,
  ChannelMessageCreatedEvent,
  ChannelMessageCreateRequest,
} from "@rootsdk/server-bot";

const VERIFY_COMMAND = "/verify";
const MEMBER_ROLE_NAME = "Member";

const pendingMembers = new Set<UserGuid>();

export function initializeVerification(_state: RootBotStartState): void {
  rootServer.community.communities.on(CommunityEvent.CommunityJoined, onMemberJoined);
  rootServer.community.channelMessages.on(ChannelMessageEvent.ChannelMessageCreated, onMessage);
}

async function getMemberRoleId(): Promise<CommunityRoleGuid | undefined> {
  const roles: CommunityRole[] = await rootServer.community.communityRoles.list();
  const matches = roles.filter((role) => role.name === MEMBER_ROLE_NAME);
  if (matches.length !== 1) {
    console.error(`Expected one role named "${MEMBER_ROLE_NAME}"`);
    return;
  }
  return matches[0].id;
}

async function onMemberJoined(evt: CommunityJoinedEvent): Promise<void> {
  try {
    if (RootGuidConverter.toRootGuidType(evt.userId) !== RootGuidType.Person) return;

    const community: Community = await rootServer.community.communities.get();
    if (!community.defaultChannelId) return;

    const messageRequest: ChannelMessageCreateRequest = {
      channelId: community.defaultChannelId,
      content:
        `Welcome, [@new member](root://user/${evt.userId})! ` +
        `Type \`${VERIFY_COMMAND}\` here to request the Member role.`,
    };

    await rootServer.community.channelMessages.create(messageRequest);
  } catch (xcpt: unknown) {
    handleError(xcpt, "onMemberJoined");
  }
}

async function onMessage(evt: ChannelMessageCreatedEvent): Promise<void> {
  if (evt.messageType === MessageType.System) return;
  if (evt.messageContent?.trim().toLowerCase() !== VERIFY_COMMAND) return;
  if (RootGuidConverter.toRootGuidType(evt.userId) !== RootGuidType.Person) return;
  if (pendingMembers.has(evt.userId)) return;
  pendingMembers.add(evt.userId);
  try {
    const community = await rootServer.community.communities.get();
    if (evt.channelId !== community.defaultChannelId) return;

    const roleId = await getMemberRoleId();
    if (!roleId) return;

    await assignMemberRole(evt.userId, evt.channelId, roleId);
  } catch (xcpt: unknown) {
    handleError(xcpt, "onMessage");
  } finally {
    pendingMembers.delete(evt.userId);
  }
}

async function assignMemberRole(userId: UserGuid, channelId: ChannelGuid, roleId: CommunityRoleGuid): Promise<void> {
  const memberRequest: CommunityMemberGetRequest = { userId };
  const member: CommunityMember = await rootServer.community.communityMembers.get(memberRequest);
  if (member.communityRoleIds?.includes(roleId)) return;

  const roleRequest: CommunityMemberRoleAddRequest = {
    communityRoleId: roleId,
    userIds: [userId],
  };

  await rootServer.community.communityMemberRoles.add(roleRequest);

  const messageRequest: ChannelMessageCreateRequest = {
    channelId,
    content:
      `[@member](root://user/${userId}) received the **${MEMBER_ROLE_NAME}** role. Welcome to the community!`,
  };

  await rootServer.community.channelMessages.create(messageRequest);
}

function handleError(xcpt: unknown, context: string): void {
  if (xcpt instanceof RootApiException) {
    switch (xcpt.errorCode) {
      case ErrorCodeType.NoPermissionToCreate:
        console.error(`[${context}] Missing createMessage permission in root-manifest.json`);
        break;
      case ErrorCodeType.TooManyRequests:
        console.error(`[${context}] Rate limited — commands max ~5 req/s`);
        break;
      default:
        console.error(`[${context}] RootApiException:`, xcpt.errorCode);
    }
  } else if (xcpt instanceof Error) {
    console.error(`[${context}] Unexpected error:`, xcpt.message);
  }
}
