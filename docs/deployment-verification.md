# Deployment Verification

A deployment reporting `READY` does **not** mean it works. During the incident that
followed PR #9, the production web deployment was `READY` with a published alias while
every route returned 404, because the project's build command was an empty string. Vercel
treated that as "no build step", the build finished in 78 ms, and an empty output was
promoted to production.

These checks exist so that cannot happen again silently.

## The failure that motivated this file

| Signal | Looked like | Actually meant |
| --- | --- | --- |
| Deployment status | `READY` | The build container exited zero |
| Alias | Assigned to production | Traffic was pointed at an empty output |
| Build duration | 78 ms | Nothing was built |
| User experience | "This page does not exist" | Every route 404 |

The tell is in the build log, not the status:

```
Build Completed in /vercel/output [78ms]
```

A real Next.js build prints `Detected Next.js version: …`, then `> next build`, then the
route table, and takes tens of seconds.

## Check 1 — project settings must not be blank

Run this one first. It is the cause of the 404 incident and costs one API call.

```
get_project(prj_97clu3PBISdpaFHOf2snAWolZ7YN)   # web
get_project(prj_IqEUZMLtkJ782m7ozAY8IAr5J3Ca)   # api
```

Required state:

| Project | `rootDirectory` | `buildCommand` | `installCommand` |
| --- | --- | --- | --- |
| `vyro` (web) | `apps/web` | `npm run build --workspace @vyro/web` | `npm ci` |
| `vyro-api` | unset (repo root) | empty is correct — the function is compiled by `vercel build` | `npm ci` |

**Never pass an empty string to `update_project` to mean "reset to default".** The API
accepts `""` and stores it, which disables the build step. Omit the field instead.

## Check 2 — the build log must show real work

```
get_deployment_events(<deployment id>)
```

For the web project, require all of:

- `Detected Next.js version: 16.4.6`
- `Running "npm run build --workspace @vyro/web"`
- `> next build`
- `Build Completed in /vercel/output` with a duration in the tens of seconds

If the log shows only `Build Completed in … [78ms]` and no install step, the project
settings are wrong. Fix Check 1 and redeploy; do not investigate the application.

For the API project, require `Using TypeScript …` followed by no `error TS` lines.

## Check 3 — the deployment must have functions

```
get_deployment(dpl_…)
```

- Web: `lambdaRuntimeStats` present, and `functions` listing the app routes.
- API: `functions` containing `api/index.ts`.

An empty `output: []` on the lambda entry with no `lambdaRuntimeStats` means no function
code was produced.

## Check 4 — HTTP, from outside the build environment

`READY` plus functions is still not proof. Fetch the real URLs:

```
GET https://vyro-theta-taupe.vercel.app/            -> 200, contains app markup
GET https://vyro-theta-taupe.vercel.app/status/api  -> apiProxy: reachable
GET https://vyro-api-rho.vercel.app/api/health      -> {"status":"ok","cluster":"mainnet-beta"}
```

The development sandbox has **no outbound network**, so these calls cannot be made from
there — `curl` to any public host returns HTTP `000`. Checks 1–3 are the strongest
verification obtainable inside it. Check 4 must be done by a person or by a runner with
egress, and the result recorded before describing a deployment as working.

## Check 5 — `API_INTERNAL_URL`

The web project must have `API_INTERNAL_URL=https://vyro-api-rho.vercel.app/api`. Two
things are easy to get wrong:

- The `/api` suffix is required: the API function is mounted there.
- A loopback value is rejected at runtime by design (see `lib/api-origin.ts`), so a
  mistake surfaces as `API_MISCONFIGURED` on `/status/api` rather than a silent failure.

Changing this variable only affects deployments created **after** the change. Redeploy
the web project after editing it.
