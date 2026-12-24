-- A database made by commit 16d4b42, before accounts had an email address.
-- Its user "omer" has the tests' password, a pick, and a session with the cookie "old-session".
BEGIN TRANSACTION;
CREATE TABLE forecasts (
	game_id VARCHAR NOT NULL, 
	home_win_probability DOUBLE NOT NULL, 
	reasons JSON NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (game_id), 
	CONSTRAINT probability CHECK (home_win_probability BETWEEN 0 AND 1), 
	FOREIGN KEY(game_id) REFERENCES games (id)
);
CREATE TABLE games (
	id VARCHAR NOT NULL, 
	espn_id VARCHAR NOT NULL, 
	season INTEGER NOT NULL, 
	counts_for_record BOOLEAN NOT NULL, 
	date DATE NOT NULL, 
	tipoff_at DATETIME NOT NULL, 
	status VARCHAR NOT NULL, 
	neutral_site BOOLEAN NOT NULL, 
	home_team_id VARCHAR NOT NULL, 
	away_team_id VARCHAR NOT NULL, 
	home_score INTEGER, 
	away_score INTEGER, 
	winner VARCHAR, 
	espn_home_wins INTEGER, 
	espn_home_losses INTEGER, 
	espn_away_wins INTEGER, 
	espn_away_losses INTEGER, 
	PRIMARY KEY (id), 
	CONSTRAINT status CHECK (status IN ('scheduled', 'live', 'final', 'postponed', 'cancelled')), 
	CONSTRAINT winner CHECK (winner IN ('home', 'away')), 
	CONSTRAINT final_has_winner CHECK ((status = 'final') = (winner IS NOT NULL)), 
	UNIQUE (espn_id), 
	FOREIGN KEY(home_team_id) REFERENCES teams (id), 
	FOREIGN KEY(away_team_id) REFERENCES teams (id)
);
INSERT INTO "games" VALUES('old','old',2027,1,'2026-12-25','2026-12-25 17:00:00.000000','scheduled',0,'18','24',NULL,NULL,NULL,NULL,NULL,NULL,NULL);
CREATE TABLE import_runs (
	name VARCHAR NOT NULL, 
	succeeded_at DATETIME NOT NULL, 
	PRIMARY KEY (name)
);
CREATE TABLE injuries (
	player_id VARCHAR NOT NULL, 
	status VARCHAR NOT NULL, 
	reason VARCHAR, 
	expected_return DATE, 
	updated_at DATETIME, 
	PRIMARY KEY (player_id), 
	CONSTRAINT status CHECK (status IN ('questionable', 'out', 'unknown'))
);
CREATE TABLE login_sessions (
	token_hash VARCHAR NOT NULL, 
	user_id INTEGER NOT NULL, 
	expires_at DATETIME NOT NULL, 
	PRIMARY KEY (token_hash), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);
INSERT INTO "login_sessions" VALUES('13c49aa4e416f7a6e0f164f9aa999c65b7fbfb6d4d06329a2602997f8cf10985',1,'2027-01-24 15:00:00.000000');
CREATE TABLE meta (
	"key" VARCHAR NOT NULL, 
	value VARCHAR NOT NULL, 
	PRIMARY KEY ("key")
);
CREATE TABLE picks (
	id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	game_id VARCHAR NOT NULL, 
	side VARCHAR NOT NULL, 
	locked_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT one_pick_per_game UNIQUE (user_id, game_id), 
	CONSTRAINT side CHECK (side IN ('home', 'away')), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
	FOREIGN KEY(game_id) REFERENCES games (id)
);
INSERT INTO "picks" VALUES(1,1,'old','home','2026-12-25 15:00:00.000000');
CREATE TABLE roster_players (
	id VARCHAR NOT NULL, 
	team_id VARCHAR NOT NULL, 
	name VARCHAR NOT NULL, 
	jersey VARCHAR, 
	position VARCHAR, 
	PRIMARY KEY (id), 
	FOREIGN KEY(team_id) REFERENCES teams (id)
);
CREATE TABLE season_averages (
	player_id VARCHAR NOT NULL, 
	season INTEGER NOT NULL, 
	games INTEGER NOT NULL, 
	minutes DOUBLE NOT NULL, 
	points DOUBLE NOT NULL, 
	rebounds DOUBLE NOT NULL, 
	assists DOUBLE NOT NULL, 
	steals DOUBLE NOT NULL, 
	blocks DOUBLE NOT NULL, 
	field_goal_pct DOUBLE, 
	three_point_pct DOUBLE, 
	free_throw_pct DOUBLE, 
	PRIMARY KEY (player_id), 
	CONSTRAINT has_played CHECK (games >= 1)
);
CREATE TABLE teams (
	id VARCHAR NOT NULL, 
	abbreviation VARCHAR NOT NULL, 
	name VARCHAR NOT NULL, 
	PRIMARY KEY (id)
);
INSERT INTO "teams" VALUES('1','ATL','Atlanta Hawks');
INSERT INTO "teams" VALUES('2','BOS','Boston Celtics');
INSERT INTO "teams" VALUES('17','BKN','Brooklyn Nets');
INSERT INTO "teams" VALUES('30','CHA','Charlotte Hornets');
INSERT INTO "teams" VALUES('4','CHI','Chicago Bulls');
INSERT INTO "teams" VALUES('5','CLE','Cleveland Cavaliers');
INSERT INTO "teams" VALUES('6','DAL','Dallas Mavericks');
INSERT INTO "teams" VALUES('7','DEN','Denver Nuggets');
INSERT INTO "teams" VALUES('8','DET','Detroit Pistons');
INSERT INTO "teams" VALUES('9','GS','Golden State Warriors');
INSERT INTO "teams" VALUES('10','HOU','Houston Rockets');
INSERT INTO "teams" VALUES('11','IND','Indiana Pacers');
INSERT INTO "teams" VALUES('12','LAC','LA Clippers');
INSERT INTO "teams" VALUES('13','LAL','Los Angeles Lakers');
INSERT INTO "teams" VALUES('29','MEM','Memphis Grizzlies');
INSERT INTO "teams" VALUES('14','MIA','Miami Heat');
INSERT INTO "teams" VALUES('15','MIL','Milwaukee Bucks');
INSERT INTO "teams" VALUES('16','MIN','Minnesota Timberwolves');
INSERT INTO "teams" VALUES('3','NO','New Orleans Pelicans');
INSERT INTO "teams" VALUES('18','NY','New York Knicks');
INSERT INTO "teams" VALUES('25','OKC','Oklahoma City Thunder');
INSERT INTO "teams" VALUES('19','ORL','Orlando Magic');
INSERT INTO "teams" VALUES('20','PHI','Philadelphia 76ers');
INSERT INTO "teams" VALUES('21','PHX','Phoenix Suns');
INSERT INTO "teams" VALUES('22','POR','Portland Trail Blazers');
INSERT INTO "teams" VALUES('23','SAC','Sacramento Kings');
INSERT INTO "teams" VALUES('24','SA','San Antonio Spurs');
INSERT INTO "teams" VALUES('28','TOR','Toronto Raptors');
INSERT INTO "teams" VALUES('26','UTAH','Utah Jazz');
INSERT INTO "teams" VALUES('27','WSH','Washington Wizards');
CREATE TABLE users (
	id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, 
	username VARCHAR(20) COLLATE "NOCASE" NOT NULL, 
	password_hash VARCHAR NOT NULL, 
	created_at DATETIME NOT NULL, 
	UNIQUE (username)
);
INSERT INTO "users" VALUES(1,'omer','$argon2id$v=19$m=65536,t=3,p=4$14RQUuBg74KrykOnJVTMpg$ThuzTuELSuwqrvRfd7lTX6jYaU95sOWloWztMAa1kyQ','2026-12-25 15:00:00.000000');
CREATE INDEX ix_login_sessions_user_id ON login_sessions (user_id);
CREATE INDEX ix_games_date ON games (date);
CREATE INDEX ix_games_season_tipoff ON games (season, tipoff_at);
CREATE INDEX ix_roster_players_team_id ON roster_players (team_id);
CREATE INDEX ix_picks_game_id ON picks (game_id);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('users',1);
COMMIT;
