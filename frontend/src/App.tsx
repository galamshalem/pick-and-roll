import { Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthProvider';
import { PublicOnly, RequireAuth } from './auth/guards';
import { Layout } from './components/Layout';
import { SampleSign } from './components/SampleSign';
import { AccountPage } from './pages/AccountPage';
import { AuthPage } from './pages/AuthPage';
import { BotPage } from './pages/BotPage';
import { GamePage } from './pages/GamePage';
import { LeaguePage } from './pages/LeaguePage';
import { LeaguesPage } from './pages/LeaguesPage';
import { MyPicksPage } from './pages/MyPicksPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlayerPage } from './pages/PlayerPage';
import { PointsPage } from './pages/PointsPage';
import { RecapPage } from './pages/RecapPage';
import { StatsPage } from './pages/StatsPage';
import { TeamPage } from './pages/TeamPage';
import { TeamsPage } from './pages/TeamsPage';
import { TonightPage } from './pages/TonightPage';

export function App() {
  return (
    <AuthProvider>
      <SampleSign />
      <Routes>
        <Route element={<PublicOnly />}>
          {/* No keys: the page stays while switching, and keeps the email address. */}
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
        </Route>
        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            <Route path="/" element={<TonightPage />} />
            <Route path="/games/:gameId" element={<GamePage />} />
            <Route path="/recap" element={<RecapPage />} />
            <Route path="/teams" element={<TeamsPage />} />
            <Route path="/teams/:teamId" element={<TeamPage />} />
            <Route path="/players/:playerId" element={<PlayerPage />} />
            <Route path="/bot" element={<BotPage />} />
            <Route path="/picks" element={<MyPicksPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/points" element={<PointsPage />} />
            <Route path="/leagues" element={<LeaguesPage />} />
            <Route path="/leagues/:leagueId" element={<LeaguePage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </AuthProvider>
  );
}
