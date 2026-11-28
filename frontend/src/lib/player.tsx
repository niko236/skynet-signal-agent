import {createContext, useContext} from "react";

/**
 * Контекст страницы визита: перейти к секунде записи и реплике расшифровки.
 * На других страницах контекста нет — цитаты ведут на страницу визита с ?t=&seg=.
 */
export interface PlayerApi {
  visitId: number;
  seek: (sec: number | null, segIdx?: number | null) => void;
}

export const PlayerContext = createContext<PlayerApi | null>(null);

export function usePlayer(): PlayerApi | null {
  return useContext(PlayerContext);
}
