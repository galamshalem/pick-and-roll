// Short names for the types generated from ../openapi.yaml (npm run api:types).
import type { components, operations } from './schema';

type Schemas = components['schemas'];

export type Side = Schemas['Side'];
export type User = Schemas['User'];
export type Team = Schemas['Team'];
export type Game = Schemas['Game'];
export type Pick = Schemas['Pick'];
export type TeamSummary = Schemas['TeamSummary'];
export type TeamStanding = Schemas['TeamStanding'];
export type TeamPage = Schemas['TeamPage'];
export type Recap = Schemas['Recap'];
export type GameRecap = Schemas['GameRecap'];
export type GameDetails = Schemas['GameDetails'];
export type GameEvent = Schemas['GameEvent'];
export type TeamSchedule = Schemas['TeamSchedule'];
export type Trade = Schemas['Trade'];
export type TradeMove = Schemas['TradeMove'];
export type TradeNews = operations['getTradeNews']['responses'][200]['content']['application/json'];
export type Player = Schemas['Player'];
export type PlayerSummary = Schemas['PlayerSummary'];
export type PlayerPage = Schemas['PlayerPage'];
export type Career = Schemas['Career'];
export type AllTimePlace = Schemas['AllTimePlace'];
export type CareerStats = Schemas['CareerStats'];
export type SeasonLine = Schemas['SeasonLine'];
export type PlayerAverages = Schemas['PlayerAverages'];
export type Availability = Schemas['Availability'];
export type RosterStatus = Schemas['RosterStatus'];
export type Absence = Schemas['Absence'];
export type Points = Schemas['Points'];
export type BotForecast = Schemas['BotForecast'];
export type ErrorBody = Schemas['Error'];
export type ValidationErrorBody = Schemas['ValidationError'];

export type BotReport = Schemas['BotReport'];

export type PickRecord = Schemas['Record'];
export type Stats = Schemas['Stats'];
export type BestTeam = Schemas['BestTeam'];
export type League = Schemas['League'];
export type StandingRow = Schemas['StandingRow'];
export type Standings = operations['getStandings']['responses'][200]['content']['application/json'];
export type LeaguePick =
  operations['listLeaguePicks']['responses'][200]['content']['application/json'][number];

export type Credentials = operations['login']['requestBody']['content']['application/json'];
export type Registration = operations['register']['requestBody']['content']['application/json'];
export type PasswordChange =
  operations['changePassword']['requestBody']['content']['application/json'];
export type Health = operations['getHealth']['responses'][200]['content']['application/json'];
export type GameDay = operations['listGames']['responses'][200]['content']['application/json'];
export type PicksPage = operations['listMyPicks']['responses'][200]['content']['application/json'];
