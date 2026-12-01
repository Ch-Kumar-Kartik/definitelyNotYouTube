/*
    HTTP smoke test for the /api/v1 routes (PLAN.md §8).

        npm run smoke -- [--base-url URL] [--only a,b] [--record FILE] [--compare FILE]

    Every run creates fresh users (smoke_<timestamp>_a / _b / _c) and uploads a
    1x1 PNG to Cloudinary as avatar, cover image, thumbnail and video file.
    Set SMOKE_VIDEO_PATH to upload a real video file instead.

    --record FILE   save a shape signature per check (used against the original
                    Mongo app); checks are reported but do not fail the run
    --compare FILE  diff the shape signatures against a recorded baseline, after
                    applying the documented renames (_id -> id, etc.)
*/
import fs from "node:fs";
import path from "node:path";

type Json = unknown;

interface HttpResult {
  status: number;
  body: Json;
  setCookies: string[];
}

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

const GROUPS = [
  "users",
  "healthcheck",
  "tweets",
  "subscriptions",
  "videos",
  "comments",
  "likes",
  "playlist",
  "dashboard",
  "global",
] as const;
type Group = (typeof GROUPS)[number];

const USAGE = `usage: npm run smoke -- [options]
  --base-url URL     default http://localhost:$PORT/api/v1 (PORT defaults to 8000)
  --only a,b         groups to run (users always runs first): ${GROUPS.join(",")}
  --record FILE      record shape signatures (no failures)
  --compare FILE     compare shape signatures against a recorded baseline
  --help             show this message`;

// ---------- arguments ----------

const args = process.argv.slice(2);
const argValue = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes("--help")) {
  console.log(USAGE);
  process.exit(0);
}

const baseUrl =
  argValue("--base-url") ??
  `http://localhost:${process.env.PORT || "8000"}/api/v1`;
const onlyArg = argValue("--only");
const recordFile = argValue("--record");
const compareFile = argValue("--compare");
const recording = recordFile !== undefined;

const selected = new Set<Group>(
  onlyArg
    ? onlyArg
        .split(",")
        .map((g) => g.trim())
        .filter((g): g is Group => (GROUPS as readonly string[]).includes(g))
    : GROUPS,
);
selected.add("users");
const runs = (group: Group): boolean => selected.has(group);

// ---------- HTTP helpers ----------

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const runId = Date.now().toString();
let fileCounter = 0;

const pngFile = (): [Blob, string] => {
  fileCounter += 1;
  return [
    new Blob([PNG], { type: "image/png" }),
    `smoke_${runId}_${fileCounter}.png`,
  ];
};

const videoFile = (): [Blob, string] => {
  const videoPath = process.env.SMOKE_VIDEO_PATH;
  if (!videoPath) return pngFile();
  fileCounter += 1;
  return [
    new Blob([fs.readFileSync(videoPath)]),
    `smoke_${runId}_${fileCounter}${path.extname(videoPath)}`,
  ];
};

interface RequestOptions {
  token?: string | undefined;
  json?: Json;
  rawBody?: string;
  form?: Record<string, string | [Blob, string]>;
  cookie?: string;
}

const request = async (
  method: string,
  urlPath: string,
  options: RequestOptions = {},
): Promise<HttpResult> => {
  const headers: Record<string, string> = {};
  let body: string | FormData | undefined;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = options.rawBody;
  } else if (options.form) {
    const form = new FormData();
    for (const [key, value] of Object.entries(options.form)) {
      if (typeof value === "string") form.append(key, value);
      else form.append(key, value[0], value[1]);
    }
    body = form;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body });
  const text = await res.text();
  let parsed: Json = text;
  try {
    parsed = JSON.parse(text) as Json;
  } catch {
    // non-JSON body (e.g. Express's default 404 page); keep the text
  }
  return {
    status: res.status,
    body: parsed,
    setCookies: res.headers.getSetCookie(),
  };
};

// ---------- value helpers ----------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const field = (v: unknown, key: string): unknown =>
  isRecord(v) ? v[key] : undefined;

const dataOf = (r: HttpResult): unknown => field(r.body, "data");
const messageOf = (r: HttpResult): unknown => field(r.body, "message");

// works against both the Mongo version (_id) and the Prisma version (id)
const idOf = (v: unknown): string => {
  const id = field(v, "id") ?? field(v, "_id");
  if (typeof id !== "string" && typeof id !== "number") {
    throw new CheckFailure(`no id in ${JSON.stringify(v)}`);
  }
  return String(id);
};

const firstItem = (v: unknown): unknown =>
  Array.isArray(v) ? v[0] : undefined;

// ---------- checks ----------

class CheckFailure extends Error {}

const results: CheckResult[] = [];
const signatures: Record<string, string[]> = {};

const signature = (value: unknown, prefix = ""): string[] => {
  if (Array.isArray(value)) {
    const first: unknown = value[0];
    return first === undefined
      ? [`${prefix}[]:empty`]
      : signature(first, `${prefix}[]`);
  }
  if (isRecord(value)) {
    return Object.keys(value)
      .sort()
      .flatMap((key) =>
        signature(value[key], prefix ? `${prefix}.${key}` : key),
      );
  }
  return [`${prefix}:${value === null ? "null" : typeof value}`];
};

// in --record mode a failed expectation is noted but does not stop the check,
// so fixtures (users, videos, ...) still get created against the old app
let softFailures: string[] = [];

const expect = (condition: boolean, message: string): void => {
  if (condition) return;
  if (recording) softFailures.push(message);
  else throw new CheckFailure(message);
};

const expectStatus = (r: HttpResult, status: number): void =>
  expect(
    r.status === status,
    `expected HTTP ${status}, got ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`,
  );

const expectMessage = (r: HttpResult, message: string): void =>
  expect(
    messageOf(r) === message,
    `expected message "${message}", got "${String(messageOf(r))}"`,
  );

const expectError = (r: HttpResult, status: number, message?: string): void => {
  expectStatus(r, status);
  expect(field(r.body, "success") === false, "expected success:false");
  expect(field(r.body, "data") === null, "expected data:null");
  expect(Array.isArray(field(r.body, "errors")), "expected errors array");
  if (message !== undefined) expectMessage(r, message);
};

const expectOk = (r: HttpResult, status: number, message?: string): void => {
  expectStatus(r, status);
  expect(field(r.body, "success") === true, "expected success:true");
  if (message !== undefined) expectMessage(r, message);
};

const expectKeys = (value: unknown, keys: string[], label = "data"): void => {
  if (!isRecord(value)) {
    expect(false, `${label} is not an object`);
    return;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...keys].sort();
  expect(
    JSON.stringify(actual) === JSON.stringify(wanted),
    `${label} keys ${JSON.stringify(actual)} != ${JSON.stringify(wanted)}`,
  );
};

const check = async (
  name: string,
  fn: () => Promise<HttpResult | undefined>,
): Promise<void> => {
  softFailures = [];
  try {
    const r = await fn();
    if (r !== undefined) signatures[name] = signature(r.body);
    results.push({
      name,
      ok: softFailures.length === 0,
      detail: softFailures.join("; "),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    results.push({
      name,
      ok: false,
      detail: [...softFailures, detail].join("; "),
    });
  }
};

const skip = (name: string, why: string): void => {
  results.push({ name, ok: true, detail: `SKIPPED: ${why}` });
};

// ---------- fixtures shared between groups ----------

interface SmokeUser {
  username: string;
  email: string;
  password: string;
  id: string;
  accessToken: string;
  refreshToken: string;
}

const PASSWORD = "Smoke-pass-123";
const newUser = (suffix: string) => ({
  username: `smoke_${runId}_${suffix}`,
  email: `smoke_${runId}_${suffix}@example.com`,
  fullName: `Smoke ${suffix.toUpperCase()}`,
  password: PASSWORD,
});

const register = (u: ReturnType<typeof newUser>, withAvatar = true) =>
  request("POST", "/users/register", {
    form: {
      fullName: u.fullName,
      email: u.email,
      username: u.username,
      password: u.password,
      ...(withAvatar ? { avatar: pngFile(), coverImage: pngFile() } : {}),
    },
  });

const login = async (
  u: ReturnType<typeof newUser>,
): Promise<{ r: HttpResult; user: SmokeUser }> => {
  const r = await request("POST", "/users/login", {
    json: { username: u.username, password: u.password },
  });
  expectOk(r, 200);
  const data = dataOf(r);
  const accessToken = field(data, "accessToken");
  const refreshToken = field(data, "refreshToken");
  expect(typeof accessToken === "string", "no accessToken");
  return {
    r,
    user: {
      username: u.username,
      email: u.email,
      password: u.password,
      id: idOf(field(data, "user")),
      accessToken: String(accessToken),
      refreshToken: typeof refreshToken === "string" ? refreshToken : "",
    },
  };
};

const ZERO_ID = "00000000-0000-4000-8000-000000000000";
const unknownId = (): string => process.env.SMOKE_UNKNOWN_ID ?? ZERO_ID;

const USER_KEYS = [
  "id",
  "username",
  "email",
  "fullName",
  "avatar",
  "coverImage",
  "createdAt",
  "updatedAt",
];
const PAGE_KEYS = [
  "docs",
  "totalDocs",
  "limit",
  "page",
  "totalPages",
  "pagingCounter",
  "hasPrevPage",
  "hasNextPage",
  "prevPage",
  "nextPage",
];
const OWNER_BRIEF = ["id", "username", "avatar"];
const OWNER_WITH_NAME = ["id", "username", "fullName", "avatar"];
const VIDEO_CARD = [
  "id",
  "title",
  "description",
  "thumbnail",
  "videoFile",
  "duration",
  "views",
  "createdAt",
  "owner",
];

// ---------- groups ----------

let A: SmokeUser | undefined;
let B: SmokeUser | undefined;
let videoId: string | undefined;
let tweetId: string | undefined;
let commentId: string | undefined;

const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new CheckFailure(`missing fixture: ${what}`);
  return value;
};

async function usersGroup(): Promise<void> {
  const ua = newUser("a");
  const ub = newUser("b");
  const uc = newUser("c");

  await check("U1 register", async () => {
    const r = await register(ua);
    const rb = await register(ub);
    const rc = await register(uc);
    expectStatus(r, 201);
    expectStatus(rb, 201);
    expectStatus(rc, 201);
    expect(
      field(r.body, "statusCode") === 200,
      "body statusCode should stay 200",
    );
    expectKeys(dataOf(r), USER_KEYS);
    return r;
  });

  await check("U2 duplicate username", async () => {
    const r = await register(ua);
    expectError(r, 409, "User with same email or username exists");
    return r;
  });

  await check("U3 missing avatar", async () => {
    const r = await register(newUser("noavatar"), false);
    expectError(r, 400, "Avatar file is required");
    return r;
  });

  await check("U4 missing password", async () => {
    const u = newUser("nopass");
    const r = await request("POST", "/users/register", {
      form: {
        fullName: u.fullName,
        email: u.email,
        username: u.username,
        avatar: pngFile(),
      },
    });
    expectError(r, 400, "all field are required");
    return r;
  });

  await check("U5 login sets cookies", async () => {
    const { r, user } = await login(ua);
    A = user;
    expect(
      r.setCookies.some(
        (c) =>
          c.startsWith("accessToken=") &&
          /HttpOnly/i.test(c) &&
          /Secure/i.test(c),
      ),
      "accessToken cookie missing HttpOnly/Secure",
    );
    expect(
      r.setCookies.some((c) => c.startsWith("refreshToken=")),
      "refreshToken cookie missing",
    );
    expectKeys(dataOf(r), ["user", "accessToken", "refreshToken"]);
    expectKeys(field(dataOf(r), "user"), USER_KEYS, "data.user");
    B = (await login(ub)).user;
    return r;
  });

  await check("U6 login without password", async () => {
    const r = await request("POST", "/users/login", {
      json: { email: ua.email },
    });
    expectError(r, 400, "password is required");
    return r;
  });

  await check("U7 login without identifier", async () => {
    const r = await request("POST", "/users/login", {
      json: { password: PASSWORD },
    });
    expectError(r, 400, "username or email is required");
    return r;
  });

  await check("U8 login wrong password", async () => {
    const r = await request("POST", "/users/login", {
      json: { username: ua.username, password: "wrong-password" },
    });
    expectError(r, 401, "Invalid user credentials");
    return r;
  });

  await check("U9 login unknown user", async () => {
    const r = await request("POST", "/users/login", {
      json: { username: `nouser_${runId}`, password: PASSWORD },
    });
    expectError(r, 404, "User does not exist");
    return r;
  });

  await check("U10 username-only login finds that user", async () => {
    const r = await request("POST", "/users/login", {
      json: { username: ub.username, password: ub.password },
    });
    expectOk(r, 200);
    expect(
      field(field(dataOf(r), "user"), "username") === ub.username,
      "logged in as the wrong user",
    );
    const by = await request("POST", "/users/login", {
      json: { email: ub.email, password: ub.password },
    });
    expectOk(by, 200);
    expect(
      field(field(dataOf(by), "user"), "email") === ub.email,
      "email-only login matched the wrong user",
    );
    B = (await login(ub)).user;
    return r;
  });

  await check("U11 current-user auth", async () => {
    const none = await request("GET", "/users/current-user");
    expectError(none, 401, "Unauthorized request");
    const garbage = await request("GET", "/users/current-user", {
      token: "garbage",
    });
    expectError(garbage, 401, "jwt malformed");
    const r = await request("GET", "/users/current-user", {
      token: need(A, "user A").accessToken,
    });
    expectOk(r, 200, "User fetched successfully");
    expectKeys(dataOf(r), USER_KEYS);
    return r;
  });

  await check("U12 refresh token", async () => {
    const a = need(A, "user A");
    const r = await request("POST", "/users/refresh-token", {
      json: { refreshToken: a.refreshToken },
    });
    expectOk(r, 200, "Access token refreshed");
    const data = dataOf(r);
    expectKeys(data, ["accessToken", "refreshToken"]);
    const nextRefresh = field(data, "refreshToken");
    expect(
      typeof nextRefresh === "string" && nextRefresh.length > 0,
      "no new refreshToken",
    );
    expect(
      r.setCookies.some(
        (c) =>
          c.startsWith("refreshToken=") &&
          !c.startsWith("refreshToken=undefined"),
      ),
      "refreshToken cookie not set to the new token",
    );
    const stale = a.refreshToken;
    A = {
      ...a,
      accessToken: String(field(data, "accessToken")),
      refreshToken: String(nextRefresh),
    };
    const again = await request("POST", "/users/refresh-token", {
      json: { refreshToken: stale },
    });
    expectError(again, 401, "Refresh token is expired or used");
    return r;
  });

  await check("U14 update account", async () => {
    const a = need(A, "user A");
    const r = await request("PATCH", "/users/update-account", {
      token: a.accessToken,
      json: { fullName: "Smoke A Renamed", email: a.email },
    });
    expectOk(r, 200, "Account details updated successfully");
    expectKeys(dataOf(r), USER_KEYS);
    const bad = await request("PATCH", "/users/update-account", {
      token: a.accessToken,
      json: {},
    });
    expectError(bad, 400, "All fields are required");
    return r;
  });

  await check("U15 avatar", async () => {
    const a = need(A, "user A");
    const r = await request("PATCH", "/users/avatar", {
      token: a.accessToken,
      form: { avatar: pngFile() },
    });
    expectOk(r, 200, "Avatar image updated successfully");
    expectKeys(dataOf(r), USER_KEYS);
    const missing = await request("PATCH", "/users/avatar", {
      token: a.accessToken,
      form: {},
    });
    expectError(missing, 400, "Avatar file is missing");
    return r;
  });

  await check("U16 cover image", async () => {
    const a = need(A, "user A");
    const r = await request("PATCH", "/users/cover-image", {
      token: a.accessToken,
      form: { coverImage: pngFile() },
    });
    expectOk(r, 200, "Cover image updated successfully");
    expectKeys(dataOf(r), USER_KEYS);
    const missing = await request("PATCH", "/users/cover-image", {
      token: a.accessToken,
      form: {},
    });
    expectError(missing, 400, "Cover image file is missing");
    return r;
  });

  await check("U17 channel profile", async () => {
    const r = await request(
      "GET",
      `/users/c/${need(A, "user A").username.toUpperCase()}`,
      { token: need(B, "user B").accessToken },
    );
    expectOk(r, 200, "User channel fetched successfully");
    expectKeys(dataOf(r), [
      "id",
      "username",
      "email",
      "fullName",
      "avatar",
      "coverImage",
      "subscribersCount",
      "channelsSubscribedToCount",
      "isSubscribed",
    ]);
    return r;
  });

  await check("U18 unknown channel", async () => {
    const r = await request("GET", `/users/c/nouser_${runId}`, {
      token: need(A, "user A").accessToken,
    });
    expectError(r, 404, "channel does not exists");
    return r;
  });

  await check("U19 watch history", async () => {
    const r = await request("GET", "/users/history", {
      token: need(A, "user A").accessToken,
    });
    expectOk(r, 200, "Watch history fetched successfully");
    expect(Array.isArray(dataOf(r)), "data should be an array");
    return r;
  });

  await check("U20 change password", async () => {
    const c = (await login(uc)).user;
    const wrong = await request("POST", "/users/change-password", {
      token: c.accessToken,
      json: { oldPassword: "wrong-password", newPassword: "New-pass-456" },
    });
    expectError(wrong, 400, "Invalid old password");
    const r = await request("POST", "/users/change-password", {
      token: c.accessToken,
      json: { oldPassword: PASSWORD, newPassword: "New-pass-456" },
    });
    expectOk(r, 200, "Password changed successfully");
    const relog = await request("POST", "/users/login", {
      json: { username: uc.username, password: "New-pass-456" },
    });
    expectOk(relog, 200);
    return r;
  });

  await check("U21 logout", async () => {
    const c = (await login({ ...uc, password: "New-pass-456" })).user;
    const r = await request("POST", "/users/logout", { token: c.accessToken });
    expectOk(r, 200, "User logged Out");
    expectKeys(dataOf(r), []);
    expect(
      r.setCookies.some((cookie) => cookie.startsWith("accessToken=;")),
      "accessToken cookie not cleared",
    );
    const refresh = await request("POST", "/users/refresh-token", {
      json: { refreshToken: c.refreshToken },
    });
    expectError(refresh, 401);
    return r;
  });
}

async function healthcheckGroup(): Promise<void> {
  await check("H1 healthcheck", async () => {
    const r = await request("GET", "/healthcheck");
    expectOk(r, 200, "OK");
    expectKeys(dataOf(r), ["uptime", "timestamp"]);
    return r;
  });
}

async function tweetsGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");

  await check("T1 create tweet", async () => {
    const r = await request("POST", "/tweets", {
      token: a.accessToken,
      json: { content: "  hi  " },
    });
    expectOk(r, 201, "Tweet created successfully");
    expect(field(dataOf(r), "content") === "hi", "content should be trimmed");
    tweetId = idOf(dataOf(r));
    return r;
  });

  await check("T2 empty tweet", async () => {
    const r = await request("POST", "/tweets", {
      token: a.accessToken,
      json: { content: "" },
    });
    expectError(r, 400, "Tweet content is required");
    return r;
  });

  await check("T3 user tweets", async () => {
    const r = await request("GET", `/tweets/user/${a.id}`, {
      token: b.accessToken,
    });
    expectOk(r, 200, "Tweets fetched successfully");
    expectKeys(field(firstItem(dataOf(r)), "owner"), OWNER_WITH_NAME, "owner");
    const bad = await request("GET", "/tweets/user/bad", {
      token: b.accessToken,
    });
    expectError(bad, 400, "Invalid user ID");
    return r;
  });

  await check("T4 update tweet", async () => {
    const id = need(tweetId, "tweet");
    const r = await request("PATCH", `/tweets/${id}`, {
      token: a.accessToken,
      json: { content: "updated" },
    });
    expectOk(r, 200, "Tweet updated successfully");
    expect(field(dataOf(r), "content") === "updated", "content not updated");
    const other = await request("PATCH", `/tweets/${id}`, {
      token: b.accessToken,
      json: { content: "x" },
    });
    expectError(other, 403, "You can't modify this tweet");
    const missing = await request("PATCH", `/tweets/${unknownId()}`, {
      token: a.accessToken,
      json: { content: "x" },
    });
    expectError(missing, 404, "Tweet not found");
    return r;
  });

  await check("T5 delete tweet", async () => {
    const created = await request("POST", "/tweets", {
      token: a.accessToken,
      json: { content: "to delete" },
    });
    const r = await request("DELETE", `/tweets/${idOf(dataOf(created))}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Tweet deleted successfully");
    expectKeys(dataOf(r), []);
    return r;
  });
}

async function subscriptionsGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");

  await check("S1 toggle subscription", async () => {
    const on = await request("POST", `/subscriptions/c/${a.id}`, {
      token: b.accessToken,
    });
    expectOk(on, 200, "Subscribed successfully");
    expect(
      field(dataOf(on), "isSubscribed") === true,
      "expected isSubscribed:true",
    );
    const off = await request("POST", `/subscriptions/c/${a.id}`, {
      token: b.accessToken,
    });
    expectOk(off, 200, "Unsubscribed successfully");
    expect(
      field(dataOf(off), "isSubscribed") === false,
      "expected isSubscribed:false",
    );
    const again = await request("POST", `/subscriptions/c/${a.id}`, {
      token: b.accessToken,
    });
    expectOk(again, 200);
    return on;
  });

  await check("S2 self subscription", async () => {
    const r = await request("POST", `/subscriptions/c/${a.id}`, {
      token: a.accessToken,
    });
    expectError(r, 400, "You can't subscribe to your own channel");
    return r;
  });

  await check("S3 bad channel", async () => {
    const missing = await request("POST", `/subscriptions/c/${unknownId()}`, {
      token: b.accessToken,
    });
    expectError(missing, 404, "Channel not found");
    const r = await request("POST", "/subscriptions/c/bad", {
      token: b.accessToken,
    });
    expectError(r, 400, "Invalid channel ID");
    return r;
  });

  await check("S4 channel subscribers", async () => {
    const r = await request("GET", `/subscriptions/c/${a.id}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Subscribers fetched successfully");
    const item = firstItem(dataOf(r));
    expectKeys(item, ["subscribedAt", "subscriber"], "item");
    expectKeys(field(item, "subscriber"), OWNER_WITH_NAME, "subscriber");
    return r;
  });

  await check("S5 subscribed channels", async () => {
    const r = await request("GET", `/subscriptions/u/${b.id}`, {
      token: b.accessToken,
    });
    expectOk(r, 200, "Subscribed channels fetched successfully");
    const item = firstItem(dataOf(r));
    expectKeys(item, ["subscribedAt", "channel"], "item");
    expectKeys(field(item, "channel"), OWNER_WITH_NAME, "channel");
    return r;
  });

  await check("S6 profile isSubscribed", async () => {
    const r = await request("GET", `/users/c/${a.username}`, {
      token: b.accessToken,
    });
    expectOk(r, 200);
    expect(
      field(dataOf(r), "isSubscribed") === true,
      "expected isSubscribed:true",
    );
    expect(
      field(dataOf(r), "subscribersCount") === 1,
      "expected subscribersCount:1",
    );
    return r;
  });
}

const publishVideo = (token: string, title: string) =>
  request("POST", "/videos", {
    token,
    form: {
      title,
      description: "smoke test video",
      videoFile: videoFile(),
      thumbnail: pngFile(),
    },
  });

async function videosGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");
  const title = `smoke video ${runId}`;

  await check("V1 publish video", async () => {
    const r = await publishVideo(a.accessToken, title);
    expectOk(r, 201, "Video published successfully");
    expect(field(dataOf(r), "views") === 0, "views should start at 0");
    expect(field(dataOf(r), "isPublished") === true, "should be published");
    videoId = idOf(dataOf(r));
    return r;
  });

  await check("V2 publish validation", async () => {
    const noTitle = await request("POST", "/videos", {
      token: a.accessToken,
      form: { description: "d", videoFile: videoFile(), thumbnail: pngFile() },
    });
    expectError(noTitle, 400, "Title is required");
    const noDescription = await request("POST", "/videos", {
      token: a.accessToken,
      form: { title: "t", videoFile: videoFile(), thumbnail: pngFile() },
    });
    expectError(noDescription, 400, "Description is required");
    const noFiles = await request("POST", "/videos", {
      token: a.accessToken,
      form: { title: "t", description: "d" },
    });
    expectError(noFiles, 400, "Both a video file and a thumbnail are required");
    return noTitle;
  });

  await check("V3 list videos", async () => {
    const r = await request("GET", "/videos", { token: a.accessToken });
    expectOk(r, 200, "Videos fetched successfully");
    expectKeys(dataOf(r), PAGE_KEYS);
    const doc = firstItem(field(dataOf(r), "docs"));
    expectKeys(doc, [...VIDEO_CARD, "isPublished"], "docs[0]");
    expectKeys(field(doc, "owner"), OWNER_BRIEF, "docs[0].owner");
    return r;
  });

  await check("V4 search and paging", async () => {
    const r = await request(
      "GET",
      `/videos?query=${encodeURIComponent(runId)}&sortBy=views&sortType=asc&page=1&limit=1`,
      { token: a.accessToken },
    );
    expectOk(r, 200);
    expect(field(dataOf(r), "limit") === 1, "limit should be 1");
    expect(
      field(dataOf(r), "totalDocs") === 1,
      "search should find exactly the smoke video",
    );
    return r;
  });

  await check("V5 bad userId filter", async () => {
    const r = await request("GET", "/videos?userId=bad", {
      token: a.accessToken,
    });
    expectError(r, 400, "Invalid user ID");
    return r;
  });

  await check("V6 get video counts views", async () => {
    const id = need(videoId, "video");
    const first = await request("GET", `/videos/${id}`, {
      token: b.accessToken,
    });
    expectOk(first, 200, "Video fetched successfully");
    const second = await request("GET", `/videos/${id}`, {
      token: b.accessToken,
    });
    const v1 = field(dataOf(first), "views");
    const v2 = field(dataOf(second), "views");
    expect(
      typeof v1 === "number" && v2 === v1 + 1,
      `views ${String(v1)} -> ${String(v2)}`,
    );
    expectKeys(field(dataOf(second), "owner"), OWNER_WITH_NAME, "owner");
    return second;
  });

  await check("V7 toggle publish", async () => {
    const id = need(videoId, "video");
    const r = await request("PATCH", `/videos/toggle/publish/${id}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Video unpublished");
    expectKeys(dataOf(r), ["isPublished"]);
    return r;
  });

  await check("V8 unpublished visibility", async () => {
    const id = need(videoId, "video");
    const other = await request("GET", `/videos/${id}`, {
      token: b.accessToken,
    });
    expectError(other, 404, "Video not found");
    const owner = await request("GET", `/videos/${id}`, {
      token: a.accessToken,
    });
    expectOk(owner, 200);
    return other;
  });

  await check("V9 userId filter and unpublished", async () => {
    const asOther = await request("GET", `/videos?userId=${a.id}`, {
      token: b.accessToken,
    });
    expect(
      field(dataOf(asOther), "totalDocs") === 0,
      "unpublished video leaked to another user",
    );
    const asOwner = await request("GET", `/videos?userId=${a.id}`, {
      token: a.accessToken,
    });
    expect(
      field(dataOf(asOwner), "totalDocs") === 1,
      "owner should see the unpublished video",
    );
    const republish = await request(
      "PATCH",
      `/videos/toggle/publish/${need(videoId, "video")}`,
      {
        token: a.accessToken,
      },
    );
    expectOk(republish, 200, "Video published");
    return asOwner;
  });

  await check("V10 update video", async () => {
    const id = need(videoId, "video");
    const r = await request("PATCH", `/videos/${id}`, {
      token: a.accessToken,
      form: { title: `${title} renamed` },
    });
    expectOk(r, 200, "Video updated successfully");
    const other = await request("PATCH", `/videos/${id}`, {
      token: b.accessToken,
      form: { title: "x" },
    });
    expectError(other, 403, "You can't modify this video");
    const nothing = await request("PATCH", `/videos/${id}`, {
      token: a.accessToken,
      form: {},
    });
    expectError(
      nothing,
      400,
      "Provide a title, description or thumbnail to update",
    );
    return r;
  });
}

async function commentsGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");
  if (videoId === undefined) {
    skip("CM1-CM6 comments", "needs a video (run with the videos group)");
    return;
  }
  const vid = videoId;

  await check("CM1 add comment", async () => {
    const r = await request("POST", `/comments/${vid}`, {
      token: a.accessToken,
      json: { content: "nice video" },
    });
    expectOk(r, 201, "Comment added successfully");
    commentId = idOf(dataOf(r));
    return r;
  });

  await check("CM2 add comment validation", async () => {
    const missing = await request("POST", `/comments/${unknownId()}`, {
      token: a.accessToken,
      json: { content: "x" },
    });
    expectError(missing, 404, "Video not found");
    const bad = await request("POST", "/comments/bad", {
      token: a.accessToken,
      json: { content: "x" },
    });
    expectError(bad, 400, "Invalid video ID");
    const empty = await request("POST", `/comments/${vid}`, {
      token: a.accessToken,
      json: { content: "" },
    });
    expectError(empty, 400, "Comment content is required");
    return empty;
  });

  await check("CM3 list comments", async () => {
    const r = await request("GET", `/comments/${vid}?page=1&limit=10`, {
      token: b.accessToken,
    });
    expectOk(r, 200, "Comments fetched successfully");
    expectKeys(dataOf(r), PAGE_KEYS);
    const doc = firstItem(field(dataOf(r), "docs"));
    expectKeys(doc, ["id", "content", "createdAt", "owner"], "docs[0]");
    expectKeys(field(doc, "owner"), OWNER_BRIEF, "docs[0].owner");
    return r;
  });

  await check("CM4 paging validation", async () => {
    const page0 = await request("GET", `/comments/${vid}?page=0`, {
      token: b.accessToken,
    });
    expectError(page0, 400, "page must be a positive integer");
    const limit101 = await request("GET", `/comments/${vid}?limit=101`, {
      token: b.accessToken,
    });
    expectError(limit101, 400, "limit must be an integer between 1 and 100");
    const fraction = await request("GET", `/comments/${vid}?page=1.5`, {
      token: b.accessToken,
    });
    expectError(fraction, 400);
    return page0;
  });

  await check("CM5 update comment", async () => {
    const id = need(commentId, "comment");
    const r = await request("PATCH", `/comments/c/${id}`, {
      token: a.accessToken,
      json: { content: "edited" },
    });
    expectOk(r, 200, "Comment updated successfully");
    const other = await request("PATCH", `/comments/c/${id}`, {
      token: b.accessToken,
      json: { content: "x" },
    });
    expectError(other, 403, "You are not allowed to update this comment");
    const missing = await request("PATCH", `/comments/c/${unknownId()}`, {
      token: a.accessToken,
      json: { content: "x" },
    });
    expectError(missing, 404, "Comment not found");
    return r;
  });

  await check("CM6 delete comment", async () => {
    const created = await request("POST", `/comments/${vid}`, {
      token: a.accessToken,
      json: { content: "to delete" },
    });
    const id = idOf(dataOf(created));
    const other = await request("DELETE", `/comments/c/${id}`, {
      token: b.accessToken,
    });
    expectError(other, 403, "You are not allowed to delete this comment");
    const r = await request("DELETE", `/comments/c/${id}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Comment deleted successfully");
    expectKeys(dataOf(r), []);
    return r;
  });
}

async function likesGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");
  if (videoId === undefined) {
    skip("L1-L5 likes", "needs a video (run with the videos group)");
    return;
  }
  const vid = videoId;

  await check("L1 toggle video like", async () => {
    const on = await request("POST", `/likes/toggle/v/${vid}`, {
      token: b.accessToken,
    });
    expectOk(on, 200, "Video liked successfully");
    expect(field(dataOf(on), "isLiked") === true, "expected isLiked:true");
    const off = await request("POST", `/likes/toggle/v/${vid}`, {
      token: b.accessToken,
    });
    expectOk(off, 200, "Video unliked successfully");
    expect(field(dataOf(off), "isLiked") === false, "expected isLiked:false");
    return on;
  });

  await check("L2 toggle comment and tweet likes", async () => {
    const comment = await request("POST", `/comments/${vid}`, {
      token: a.accessToken,
      json: { content: "like me" },
    });
    const c = await request(
      "POST",
      `/likes/toggle/c/${idOf(dataOf(comment))}`,
      {
        token: b.accessToken,
      },
    );
    expectOk(c, 200, "Comment liked successfully");
    const tweet = await request("POST", "/tweets", {
      token: a.accessToken,
      json: { content: "like me" },
    });
    const t = await request("POST", `/likes/toggle/t/${idOf(dataOf(tweet))}`, {
      token: b.accessToken,
    });
    expectOk(t, 200, "Tweet liked successfully");
    const t2 = await request("POST", `/likes/toggle/t/${idOf(dataOf(tweet))}`, {
      token: b.accessToken,
    });
    expectOk(t2, 200, "Tweet unliked successfully");
    return c;
  });

  await check("L3 like validation", async () => {
    const bad = await request("POST", "/likes/toggle/v/bad", {
      token: b.accessToken,
    });
    expectError(bad, 400, "Invalid video ID");
    const missing = await request("POST", `/likes/toggle/v/${unknownId()}`, {
      token: b.accessToken,
    });
    expectError(missing, 404, "video not found");
    return bad;
  });

  await check("L4 liked videos", async () => {
    const like = await request("POST", `/likes/toggle/v/${vid}`, {
      token: b.accessToken,
    });
    expectOk(like, 200, "Video liked successfully");
    const r = await request("GET", "/likes/videos", { token: b.accessToken });
    expectOk(r, 200, "Liked videos fetched successfully");
    const item = firstItem(dataOf(r));
    expectKeys(item, VIDEO_CARD, "item");
    expectKeys(field(item, "owner"), OWNER_BRIEF, "item.owner");
    return r;
  });

  await check("L5 liked videos hide unpublished", async () => {
    const off = await request("PATCH", `/videos/toggle/publish/${vid}`, {
      token: a.accessToken,
    });
    expectOk(off, 200, "Video unpublished");
    const r = await request("GET", "/likes/videos", { token: b.accessToken });
    const list = dataOf(r);
    expect(
      Array.isArray(list) && list.length === 0,
      "unpublished video still listed",
    );
    const on = await request("PATCH", `/videos/toggle/publish/${vid}`, {
      token: a.accessToken,
    });
    expectOk(on, 200, "Video published");
    return r;
  });
}

async function playlistGroup(): Promise<void> {
  const a = need(A, "user A");
  const b = need(B, "user B");
  let playlistId: string | undefined;
  let emptyPlaylistId: string | undefined;

  await check("PL1 create playlist", async () => {
    const r = await request("POST", "/playlist", {
      token: a.accessToken,
      json: { name: "Smoke list", description: "smoke playlist" },
    });
    expectOk(r, 201, "Playlist created successfully");
    const videos = field(dataOf(r), "videos");
    expect(Array.isArray(videos) && videos.length === 0, "videos should be []");
    playlistId = idOf(dataOf(r));
    const empty = await request("POST", "/playlist", {
      token: a.accessToken,
      json: { name: "Empty list", description: "stays empty" },
    });
    emptyPlaylistId = idOf(dataOf(empty));
    const noName = await request("POST", "/playlist", {
      token: a.accessToken,
      json: { description: "d" },
    });
    expectError(noName, 400, "Playlist name is required");
    return r;
  });

  if (videoId === undefined) {
    skip(
      "PL2-PL7 playlist videos",
      "needs a video (run with the videos group)",
    );
  } else {
    const vid = videoId;

    await check("PL2 add video twice", async () => {
      const pid = need(playlistId, "playlist");
      await request("PATCH", `/playlist/add/${vid}/${pid}`, {
        token: a.accessToken,
      });
      const r = await request("PATCH", `/playlist/add/${vid}/${pid}`, {
        token: a.accessToken,
      });
      expectOk(r, 200, "Video added to playlist successfully");
      const videos = field(dataOf(r), "videos");
      expect(
        Array.isArray(videos) &&
          videos.length === 1 &&
          String(videos[0]) === vid,
        `videos should be [${vid}], got ${JSON.stringify(videos)}`,
      );
      return r;
    });

    await check("PL3 add video validation", async () => {
      const pid = need(playlistId, "playlist");
      const other = await request("PATCH", `/playlist/add/${vid}/${pid}`, {
        token: b.accessToken,
      });
      expectError(other, 403, "Logged in user can't access this playlist");
      const missing = await request(
        "PATCH",
        `/playlist/add/${unknownId()}/${pid}`,
        {
          token: a.accessToken,
        },
      );
      expectError(missing, 404, "Video does not exist");
      const bad = await request("PATCH", `/playlist/add/${vid}/bad`, {
        token: a.accessToken,
      });
      expectError(bad, 400, "Invalid playlist ID");
      return other;
    });

    await check("PL4 user playlists", async () => {
      const r = await request("GET", `/playlist/user/${a.id}`, {
        token: b.accessToken,
      });
      expectOk(r, 200, "Playlists fetched");
      const list = dataOf(r);
      expect(Array.isArray(list), "data should be an array");
      const items = list as unknown[];
      const full = items.find((p) => idOf(p) === playlistId);
      const empty = items.find((p) => idOf(p) === emptyPlaylistId);
      expectKeys(
        full,
        [
          "id",
          "name",
          "description",
          "totalVideos",
          "thumbnail",
          "createdAt",
          "updatedAt",
        ],
        "playlist",
      );
      expect(field(full, "totalVideos") === 1, "totalVideos should be 1");
      expectKeys(
        empty,
        ["id", "name", "description", "totalVideos", "createdAt", "updatedAt"],
        "empty playlist",
      );
      return r;
    });

    await check("PL6 playlist by id", async () => {
      const r = await request(
        "GET",
        `/playlist/${need(playlistId, "playlist")}`,
        {
          token: b.accessToken,
        },
      );
      expectOk(r, 200, "Playlist fetched");
      expectKeys(dataOf(r), [
        "id",
        "name",
        "description",
        "videos",
        "totalVideos",
        "createdAt",
        "updatedAt",
        "owner",
      ]);
      expectKeys(field(dataOf(r), "owner"), OWNER_BRIEF, "owner");
      const first = firstItem(field(dataOf(r), "videos"));
      expectKeys(first, VIDEO_CARD, "videos[0]");
      return r;
    });

    await check("PL7 remove video", async () => {
      const r = await request(
        "PATCH",
        `/playlist/remove/${vid}/${need(playlistId, "playlist")}`,
        { token: a.accessToken },
      );
      expectOk(r, 200, "Video removed from playlist successfully");
      const videos = field(dataOf(r), "videos");
      expect(
        Array.isArray(videos) && videos.length === 0,
        "videos should be []",
      );
      return r;
    });
  }

  await check("PL5 playlists of unknown user", async () => {
    const r = await request("GET", `/playlist/user/${unknownId()}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Playlists fetched");
    const list = dataOf(r);
    expect(Array.isArray(list) && list.length === 0, "expected []");
    const bad = await request("GET", "/playlist/user/bad", {
      token: a.accessToken,
    });
    expectError(bad, 400, "Not a valid ID");
    return r;
  });

  await check("PL8 update playlist", async () => {
    const pid = need(playlistId, "playlist");
    const r = await request("PATCH", `/playlist/${pid}`, {
      token: a.accessToken,
      json: { name: "Renamed" },
    });
    expectOk(r, 200, "Playlist updated successfully");
    expect(field(dataOf(r), "name") === "Renamed", "name not updated");
    const nothing = await request("PATCH", `/playlist/${pid}`, {
      token: a.accessToken,
      json: {},
    });
    expectError(nothing, 400, "Provide a name or a description to update");
    return r;
  });

  await check("PL9 delete playlist", async () => {
    const pid = need(playlistId, "playlist");
    const r = await request("DELETE", `/playlist/${pid}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Playlist deleted successfully");
    expectKeys(dataOf(r), []);
    const gone = await request("GET", `/playlist/${pid}`, {
      token: a.accessToken,
    });
    expectError(gone, 404, "Playlist not found");
    return r;
  });
}

async function dashboardGroup(): Promise<void> {
  const a = need(A, "user A");

  await check("D1 channel stats", async () => {
    const r = await request("GET", "/dashboard/stats", {
      token: a.accessToken,
    });
    expectOk(r, 200, "Channel stats fetched successfully");
    const data = dataOf(r);
    expectKeys(data, [
      "totalVideos",
      "totalViews",
      "totalLikes",
      "totalSubscribers",
    ]);
    for (const key of [
      "totalVideos",
      "totalViews",
      "totalLikes",
      "totalSubscribers",
    ]) {
      expect(typeof field(data, key) === "number", `${key} should be a number`);
    }
    if (runs("subscriptions")) {
      expect(
        field(data, "totalSubscribers") === 1,
        "totalSubscribers should be 1",
      );
    }
    return r;
  });

  await check("D2 channel videos", async () => {
    const r = await request("GET", "/dashboard/videos", {
      token: a.accessToken,
    });
    expectOk(r, 200, "Channel videos fetched successfully");
    expect(Array.isArray(dataOf(r)), "data should be an array");
    return r;
  });
}

async function globalGroup(): Promise<void> {
  await check("G1 unknown route", async () => {
    const r = await request("GET", "/nope");
    expectStatus(r, 404);
    return undefined;
  });

  await check("G2 no token", async () => {
    const r = await request("GET", "/dashboard/stats");
    expectError(r, 401, "Unauthorized request");
    return r;
  });

  await check("G3 malformed JSON", async () => {
    const r = await request("POST", "/users/login", { rawBody: "{bad json" });
    expectError(r, 400);
    return r;
  });
}

async function deleteVideoLast(): Promise<void> {
  if (videoId === undefined) return;
  const a = need(A, "user A");
  await check("V11 delete video", async () => {
    const r = await request("DELETE", `/videos/${need(videoId, "video")}`, {
      token: a.accessToken,
    });
    expectOk(r, 200, "Video deleted successfully");
    expectKeys(dataOf(r), []);
    return r;
  });
}

// ---------- baseline comparison ----------

// documented contract changes (PLAN.md §9) applied to a Mongo-era signature
const normalizeBaseline = (entries: string[]): string[] =>
  entries
    .filter(
      (e) => !/(^|\.)__v:/.test(e) && !/(^|\.)watchHistory(\[\])?[.:]/.test(e),
    )
    .map((e) =>
      e
        .replace(/(^|\.|\[\]\.)_id:/g, "$1id:")
        .replace(/(^|\.|\[\]\.)_id\./g, "$1id.")
        .replace(/(^|\.)owner:string$/, "$1ownerId:string")
        .replace(/(^|\.)video:string$/, "$1videoId:string"),
    );

const compareWithBaseline = (file: string): string[] => {
  const baseline = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
    string,
    string[]
  >;
  const diffs: string[] = [];
  for (const [name, current] of Object.entries(signatures)) {
    const recorded = baseline[name];
    if (!recorded) continue;
    const expected = new Set(normalizeBaseline(recorded));
    const actual = new Set(current);
    const missing = [...expected].filter((e) => !actual.has(e));
    const extra = [...actual].filter((e) => !expected.has(e));
    if (missing.length || extra.length) {
      diffs.push(
        `${name}\n    missing: ${missing.join(", ") || "-"}\n    extra:   ${extra.join(", ") || "-"}`,
      );
    }
  }
  return diffs;
};

// ---------- main ----------

const main = async (): Promise<void> => {
  console.log(`smoke: ${baseUrl}  groups: ${[...selected].join(",")}`);
  await usersGroup();
  if (A === undefined || B === undefined) {
    console.error("users group failed to produce users A and B; stopping");
  } else {
    if (runs("healthcheck")) await healthcheckGroup();
    if (runs("tweets")) await tweetsGroup();
    if (runs("subscriptions")) await subscriptionsGroup();
    if (runs("videos")) await videosGroup();
    if (runs("comments")) await commentsGroup();
    if (runs("likes")) await likesGroup();
    if (runs("playlist")) await playlistGroup();
    if (runs("dashboard")) await dashboardGroup();
    if (runs("videos")) await deleteVideoLast();
  }
  if (runs("global")) await globalGroup();

  const width = Math.max(...results.map((r) => r.name.length));
  for (const r of results) {
    const status = r.detail.startsWith("SKIPPED")
      ? "SKIP"
      : r.ok
        ? "PASS"
        : "FAIL";
    console.log(`${status}  ${r.name.padEnd(width)}  ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n${results.length - failed.length} passed, ${failed.length} failed`,
  );

  if (recordFile) {
    fs.writeFileSync(recordFile, `${JSON.stringify(signatures, null, 2)}\n`);
    console.log(
      `recorded ${Object.keys(signatures).length} signatures to ${recordFile}`,
    );
  }

  let diffs: string[] = [];
  if (compareFile) {
    diffs = compareWithBaseline(compareFile);
    console.log(
      diffs.length
        ? `\nshape differences vs ${compareFile}:\n  ${diffs.join("\n  ")}`
        : `\nno shape differences vs ${compareFile}`,
    );
  }

  if (!recording && (failed.length > 0 || diffs.length > 0)) process.exit(1);
};

await main();
