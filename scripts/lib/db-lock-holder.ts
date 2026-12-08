/**
 * 테스트용: 다른 프로세스가 SQLite 파일의 쓰기 잠금을 잡고 있는 상황을 만든다.
 *
 * 로컬 libsql 연결은 잠금을 기다리는 동안 이벤트 루프를 막는다. 같은 프로세스 안에서는
 * 잠금을 풀어 줄 타이머가 돌지 못하므로, 잠금은 자식 프로세스가 잡는다.
 */
import { spawn } from "node:child_process";

const HOLDER_SOURCE = `
const { createClient } = require(process.argv[1]);
(async () => {
  const client = createClient({ url: process.argv[2] });
  const tx = await client.transaction("write");
  console.log("LOCKED");
  const holdMs = Number(process.argv[3]);
  if (holdMs > 0) setTimeout(async () => { await tx.rollback(); process.exit(0); }, holdMs);
  else setInterval(() => {}, 1000);
})();
`;

export interface LockHolder {
  /** 잠금을 바로 풀고 자식 프로세스가 끝날 때까지 기다린다. */
  release(): Promise<void>;
  /** 자식 프로세스가 끝나면 풀린다 (holdMs 를 줬을 때 잠금이 풀린 시점). */
  released: Promise<void>;
}

/**
 * dbUrl 파일의 쓰기 잠금을 잡은 뒤 돌아온다.
 * holdMs 를 주면 그 시간 뒤에 스스로 풀고, 안 주면 release() 를 부를 때까지 잡고 있다.
 */
export async function holdWriteLock(dbUrl: string, holdMs = 0): Promise<LockHolder> {
  const child = spawn(
    process.execPath,
    ["-e", HOLDER_SOURCE, require.resolve("@libsql/client"), dbUrl, String(holdMs)],
    { stdio: ["ignore", "pipe", "inherit"] }
  );
  const released = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("exit", (code) => reject(new Error(`잠금 프로세스가 잠금 전에 끝남 (code ${code})`)));
  });
  return {
    released,
    release: async () => {
      child.kill("SIGKILL");
      await released;
    },
  };
}
