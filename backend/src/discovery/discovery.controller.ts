import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import type { AuthenticatedRequest } from '../media/authenticated-user.js';
import { JwtAuthGuard } from '../media/jwt-auth.guard.js';
import { DiscoveryRateLimitGuard } from './discovery-rate-limit.guard.js';
import { DiscoveryService } from './discovery.service.js';
import { ContinueDiscoveryFeedSnapshotDto, CreateDiscoveryFeedSnapshotDto, DirectUserSearchDto, DiscoveryFeedQueryDto, DiscoveryFeedSnapshotPositionDto, DiscoveryGenderFilterQueryDto, DiscoveryPaginationDto, LocationSearchDto, ModerationAccountStatusDto, NearbyDiscoveryDto, ProfileActionDto, ReviewReportDto, UpdateBrowsePreferencesDto, UpdatePrivacySettingsDto, UserReportDto } from './discovery.dto.js';

@Controller('discovery')
@UseGuards(JwtAuthGuard, DiscoveryRateLimitGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class DiscoveryController {
  constructor(private readonly service: DiscoveryService) {}
  @Get('feed') feed(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryFeedQueryDto) { return this.service.getFeed(req.user.id, query); }
  @Post('feed-snapshots') startFeedSnapshot(@Req() req: AuthenticatedRequest, @Body() input: CreateDiscoveryFeedSnapshotDto) { return this.service.startDiscoveryFeedSnapshot(req.user.id, input); }
  @Post('feed-snapshots/:snapshotId/pages') continueFeedSnapshot(@Req() req: AuthenticatedRequest, @Param('snapshotId', new ParseUUIDPipe()) snapshotId: string, @Body() input: ContinueDiscoveryFeedSnapshotDto) { return this.service.continueDiscoveryFeedSnapshot(req.user.id, snapshotId, input.cursor); }
  @Put('feed-snapshots/:snapshotId/position') updateFeedSnapshotPosition(@Req() req: AuthenticatedRequest, @Param('snapshotId', new ParseUUIDPipe()) snapshotId: string, @Body() input: DiscoveryFeedSnapshotPositionDto) { return this.service.updateDiscoveryFeedSnapshotPosition(req.user.id, snapshotId, input); }
  @Get('browse-preferences') browsePreferences(@Req() req: AuthenticatedRequest) { return this.service.getBrowsePreferences(req.user.id); }
  @Put('browse-preferences') updateBrowsePreferences(@Req() req: AuthenticatedRequest, @Body() input: UpdateBrowsePreferencesDto) { return this.service.updateBrowsePreferences(req.user.id, input); }
  @Post('direct-search') directSearch(@Req() req: AuthenticatedRequest, @Body() input: DirectUserSearchDto) { return input.genderFilterApplied ? this.service.directSearch(req.user.id, input.query, input.genderIdentities, true) : this.service.directSearch(req.user.id, input.query, input.genderIdentities); }
  @Get('stats') stats(@Req() req: AuthenticatedRequest) { return this.service.getStats(req.user.id); }
  @Get('matches') matches(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.getMatches(req.user.id, query); }
  @Get('matches/:matchId') match(@Req() req: AuthenticatedRequest, @Param('matchId', new ParseUUIDPipe()) matchId: string) { return this.service.getMatch(req.user.id, matchId); }
  @Delete('matches/:matchId') unmatch(@Req() req: AuthenticatedRequest, @Param('matchId', new ParseUUIDPipe()) matchId: string) { return this.service.unmatch(req.user.id, matchId); }
  @Get('chocolates/incoming') incomingChocolates(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.getIncomingChocolates(req.user.id, query); }
  @Get('likes/incoming') incomingLikes(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.getIncomingChocolates(req.user.id, query); }
  @Get('notifications') notifications(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.getNotifications(req.user.id, query); }
  @Post('notifications/:notificationId/read') markNotificationRead(@Req() req: AuthenticatedRequest, @Param('notificationId', new ParseUUIDPipe()) notificationId: string) { return this.service.markNotificationRead(req.user.id, notificationId); }
  @Get('blocks') blockedUsers(@Req() req: AuthenticatedRequest) { return this.service.getBlockedUsers(req.user.id); }
  @Post('profiles/:targetId/block') block(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string) { return this.service.blockUser(req.user.id, id); }
  @Delete('profiles/:targetId/block') unblock(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string) { return this.service.unblockUser(req.user.id, id); }
  @Post('profiles/:targetId/report') report(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string, @Body() input: UserReportDto) { return this.service.reportUser(req.user.id, id, input); }
  @Get('moderation/reports') reports(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.reviewReports(req.user.id, query); }
  @Put('moderation/reports/:reportId') reviewReport(@Req() req: AuthenticatedRequest, @Param('reportId', new ParseUUIDPipe()) reportId: string, @Body() input: ReviewReportDto) { return this.service.reviewReport(req.user.id, reportId, input); }
  @Put('moderation/users/:targetId/status') updateAccountStatus(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string, @Body() input: ModerationAccountStatusDto) { return this.service.updateAccountStatus(req.user.id, id, input); }
  @Get('saved') saved(@Req() req: AuthenticatedRequest, @Query() query: DiscoveryPaginationDto) { return this.service.getSaved(req.user.id, query); }
  @Get('privacy') privacy(@Req() req: AuthenticatedRequest) { return this.service.getPrivacySettings(req.user.id); }
  @Put('privacy') updatePrivacy(@Req() req: AuthenticatedRequest, @Body() input: UpdatePrivacySettingsDto) { return this.service.updatePrivacySettings(req.user.id, input); }
  @Post('nearby') nearby(@Req() req: AuthenticatedRequest, @Body() input: NearbyDiscoveryDto) { return this.service.nearby(req.user.id, input); }
  @Get('nearby') nearbyPreference(@Req() req: AuthenticatedRequest) { return this.service.getNearbyPreference(req.user.id); }
  @Get('location-search') locationPreference(@Req() req: AuthenticatedRequest) { return this.service.getLocationSearchPreference(req.user.id); }
  @Post('location-search') locationSearch(@Req() req: AuthenticatedRequest, @Body() input: LocationSearchDto) { return this.service.locationSearch(req.user.id, input); }
  @Get('profiles/:targetId') profile(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string, @Query() query: DiscoveryGenderFilterQueryDto) { return query.genderFilterApplied ? this.service.getProfile(req.user.id, id, query.genderIdentities, true) : this.service.getProfile(req.user.id, id, query.genderIdentities); }
  @Post('profiles/:targetId/actions') action(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string, @Body() input: ProfileActionDto) { return this.service.action(req.user.id, id, input); }
  @Post('reset-synthetic-impressions') resetSyntheticImpressions(@Req() req: AuthenticatedRequest) { return this.service.resetSyntheticImpressions(req.user.id); }
  @Post('profiles/:targetId/saved') save(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string) { return this.service.saveProfile(req.user.id, id); }
  @Delete('profiles/:targetId/saved') unsave(@Req() req: AuthenticatedRequest, @Param('targetId', new ParseUUIDPipe()) id: string) { return this.service.unsaveProfile(req.user.id, id); }
}
