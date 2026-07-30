import type {
  AudioCueId,
  GameStageType,
  Role,
  Winner,
} from "@mafia/contracts";

export const stageLabels: Record<GameStageType, string> = {
  lobby: "Сбор игроков",
  role_reveal: "Раздача ролей",
  day_speech: "Дневные речи",
  defense_speech: "Оправдательная речь",
  voting: "Голосование",
  last_words: "Последнее слово",
  night_audio: "Ночь",
  inter_role_delay: "Ночь",
  mafia_action: "Ночь",
  don_action: "Ночь",
  don_result: "Ночь",
  hidden_role_delay: "Ночь",
  commissioner_action: "Ночь",
  commissioner_result: "Ночь",
  paused: "Игра на паузе",
  finished: "Игра завершена",
};

export const roleLabels: Record<Role, string> = {
  citizen: "Мирный житель",
  mafia: "Мафия",
  don: "Дон мафии",
  commissioner: "Комиссар",
};

export const winnerLabels: Record<Winner, string> = {
  city: "Победа мирных жителей",
  mafia: "Победа мафии",
};

export const cueLabels: Record<AudioCueId, string> = {
  day_speaker_intro: "Передача слова",
  defense_speaker_intro: "Оправдительная речь",
  last_words_speaker_intro: "Последнее слово",
  city_wins: "Победа мирных",
  mafia_wins: "Победа мафии",
  city_falls_asleep: "Город засыпает",
  city_wakes_up: "Город просыпается",
  mafia_wakes_up: "Мафия просыпается",
  mafia_falls_asleep: "Мафия засыпает",
  don_wakes_up: "Дон просыпается",
  don_falls_asleep: "Дон засыпает",
  commissioner_wakes_up: "Комиссар просыпается",
  commissioner_falls_asleep: "Комиссар засыпает",
  voting_started: "Начинается голосование",
};
