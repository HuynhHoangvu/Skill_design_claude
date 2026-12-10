# How-To Reference: Groups 06–10

**Note on stack:** written against NestJS/Next.js/PostgreSQL/Prisma/Redis/BullMQ as one concrete, currently-familiar stack so the patterns are tangible — but the underlying principles (RBAC/resource-level authorization, RLS-based tenant isolation, cache-aside, the Transactional Outbox pattern) apply the same way in any other backend/frontend/cache stack. Translate the pattern to whatever stack a future project actually uses rather than assuming this one is fixed — see `references/design-questions.md` for the stack-neutral reference table.

Original target stack for the concrete examples below: NestJS backend, Next.js (App Router) + TypeScript frontend, PostgreSQL, Prisma (or TypeORM), Redis, BullMQ, Docker/Compose/Nginx/GitHub Actions, deployed on a Hetzner VPS.

---

## 06. Authentication & Authorization

### Password hashing

Use **argon2** (argon2id variant) over bcrypt when possible — it's memory-hard and resists GPU cracking better.

```bash
npm install argon2
```

```ts
// auth/password.util.ts
import * as argon2 from 'argon2';

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 19456, // ~19 MB
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  return argon2.verify(hash, plain);
}
```

If constrained to bcrypt (e.g. ecosystem compatibility): `npm install bcrypt`, use cost factor 12+, `bcrypt.hash(plain, 12)`.

### Session vs JWT

Two viable approaches:
1. **Server-side sessions** (Redis-backed, via `express-session` + `connect-redis`) — simpler revocation, stateful, good for monoliths serving server-rendered pages.
2. **JWT access + refresh token pattern** — stateless access tokens, good for SPA/mobile clients and microservices. This is the recommended default for a NestJS API serving a separate Next.js frontend.

### JWT auth setup (passport-jwt)

```bash
npm install @nestjs/passport passport passport-jwt @nestjs/jwt
npm install -D @types/passport-jwt
```

```ts
// auth/strategies/jwt.strategy.ts
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: { sub: string; email: string; roles: string[]; tenantId: string }) {
    // attached to request.user
    return { userId: payload.sub, email: payload.email, roles: payload.roles, tenantId: payload.tenantId };
  }
}
```

```ts
// auth/auth.service.ts
@Injectable()
export class AuthService {
  constructor(private jwt: JwtService, private config: ConfigService, private redis: Redis) {}

  async issueTokens(user: { id: string; email: string; roles: string[]; tenantId: string }) {
    const accessToken = this.jwt.sign(
      { sub: user.id, email: user.email, roles: user.roles, tenantId: user.tenantId },
      { secret: this.config.get('JWT_ACCESS_SECRET'), expiresIn: '15m' },
    );
    const refreshTokenId = crypto.randomUUID();
    const refreshToken = this.jwt.sign(
      { sub: user.id, jti: refreshTokenId },
      { secret: this.config.get('JWT_REFRESH_SECRET'), expiresIn: '30d' },
    );
    // store hashed refresh token for rotation/revocation
    await this.redis.set(
      `refresh:${user.id}:${refreshTokenId}`,
      await argon2.hash(refreshToken),
      'EX',
      30 * 24 * 60 * 60,
    );
    return { accessToken, refreshToken };
  }
}
```

**Refresh token rotation**: on every refresh request, verify the presented token against the stored hash, delete that `jti` key, and issue a brand-new refresh token (new `jti`). If a refresh token is presented whose `jti` no longer exists in Redis (already used/rotated), treat it as **reuse detection** — revoke *all* refresh tokens for that user (delete `refresh:{userId}:*` keys) and force re-login, since it indicates token theft.

```ts
async refresh(oldRefreshToken: string) {
  const payload = this.jwt.verify(oldRefreshToken, { secret: this.config.get('JWT_REFRESH_SECRET') });
  const key = `refresh:${payload.sub}:${payload.jti}`;
  const storedHash = await this.redis.get(key);
  if (!storedHash || !(await argon2.verify(storedHash, oldRefreshToken))) {
    // reuse detected or expired — revoke all sessions for this user
    const keys = await this.redis.keys(`refresh:${payload.sub}:*`);
    if (keys.length) await this.redis.del(...keys);
    throw new UnauthorizedException('Refresh token invalid — all sessions revoked');
  }
  await this.redis.del(key);
  const user = await this.usersService.findById(payload.sub);
  return this.issueTokens(user);
}
```

Store the refresh token in an **httpOnly, Secure, SameSite=Strict/Lax cookie** (not localStorage) to reduce XSS exfiltration risk. Access token can be kept in memory on the frontend (not persisted).

### RBAC (guards + decorators)

```ts
// auth/decorators/roles.decorator.ts
export const ROLES_KEY = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
```

```ts
// auth/guards/roles.guard.ts
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles) return true;
    const { user } = context.switchToHttp().getRequest();
    return requiredRoles.some((role) => user?.roles?.includes(role));
  }
}
```

```ts
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'manager')
@Patch(':id/approve')
approveOrder(@Param('id') id: string) { ... }
```

Register `JwtAuthGuard` globally via `APP_GUARD` and use `@Public()` decorator + guard check to opt specific routes out (login, register, health checks).

### Resource-level authorization (CASL)

RBAC alone can't express "user can edit *their own* invoices" or "manager can edit invoices *in their department*". Use **CASL** for attribute/resource-based rules.

```bash
npm install @casl/ability
```

```ts
// casl/casl-ability.factory.ts
import { AbilityBuilder, PureAbility } from '@casl/ability';

export type AppAbility = PureAbility<[string, 'Invoice' | 'Order' | 'all']>;

@Injectable()
export class CaslAbilityFactory {
  createForUser(user: { id: string; roles: string[]; tenantId: string }) {
    const { can, cannot, build } = new AbilityBuilder<AppAbility>(PureAbility);

    if (user.roles.includes('admin')) {
      can('manage', 'all');
    } else {
      can('read', 'Invoice', { tenantId: user.tenantId });
      can('update', 'Invoice', { tenantId: user.tenantId, createdBy: user.id });
      cannot('delete', 'Invoice');
    }
    return build();
  }
}
```

```ts
// usage inside a service/controller
const ability = this.caslFactory.createForUser(req.user);
if (ability.cannot('update', subject('Invoice', invoice))) {
  throw new ForbiddenException();
}
```

For simpler needs, a hand-rolled **policy function per resource** (`canEditInvoice(user, invoice): boolean`) is sufficient and avoids a dependency — use CASL once you have 3+ resource types with overlapping conditions.

### OAuth2.0 / OIDC integration

Two paths:
- **Roll your own** with `passport-google-oauth20`, `passport-github2` etc. — fine for "Sign in with Google" as an auxiliary method.
- **Delegate to an IdP** (Keycloak self-hosted on your VPS, or Supabase Auth, or Auth0) when you need full OIDC, SSO across apps, or enterprise customers requiring SAML — much less code to maintain long-term. For a solo dev running ERP/CRM for clients, **Keycloak in Docker** alongside your stack is a strong choice since it's self-hosted (data stays on your VPS) and free.

```ts
// strategies/google.strategy.ts
@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(config: ConfigService) {
    super({
      clientID: config.get('GOOGLE_CLIENT_ID'),
      clientSecret: config.get('GOOGLE_CLIENT_SECRET'),
      callbackURL: config.get('GOOGLE_CALLBACK_URL'),
      scope: ['email', 'profile'],
    });
  }
  async validate(accessToken: string, refreshToken: string, profile: Profile) {
    return { email: profile.emails[0].value, name: profile.displayName, provider: 'google' };
  }
}
```

### MFA / 2FA (TOTP)

```bash
npm install otplib qrcode
```

```ts
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';

// enrollment
const secret = authenticator.generateSecret();
const otpauthUrl = authenticator.keyuri(user.email, 'YourApp', secret);
const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
// store `secret` encrypted in DB against the user, show qrDataUrl for them to scan

// verification at login
const isValid = authenticator.verify({ token: userProvidedCode, secret: storedSecret });
if (!isValid) throw new UnauthorizedException('Invalid 2FA code');
```

Generate 8–10 single-use **backup/recovery codes** at enrollment, store them hashed (argon2), and let the user use one in place of a TOTP code if they lose their device — mark each consumed.

### Account recovery flow

1. User requests reset via email → generate a random token (`crypto.randomBytes(32).toString('hex')`), store its **hash** (not the raw token) in DB/Redis with a short TTL (15–30 min) and the user id.
2. Email the raw token as a link (`https://app.example.com/reset-password?token=...`).
3. On submit, hash the incoming token and compare; if valid and unexpired, allow password set, then invalidate the token and **revoke all existing sessions/refresh tokens** for that user.
4. Never reveal whether an email exists ("If an account exists, we've sent a reset link") to avoid user enumeration.

### Session revocation (Redis blocklist)

For JWT access tokens (which can't be "deleted" since they're self-contained), maintain a **denylist** for the rare case you need to force-invalidate before natural expiry (e.g. compromised account, admin-forced logout):

```ts
// on logout / forced revoke
await redis.set(`blocklist:${jti}`, '1', 'EX', remainingTtlSeconds);

// in JwtStrategy.validate or a guard
const isBlocked = await redis.get(`blocklist:${payload.jti}`);
if (isBlocked) throw new UnauthorizedException('Token revoked');
```

Include a `jti` (unique token id) claim in access tokens specifically to support this. Keep access token TTL short (15 min) so the blocklist stays small and short-lived.

### Multi-tenant isolation

Two concrete patterns:

**1. Row-level with `tenant_id` + Postgres RLS (recommended default for SaaS at small/medium scale)**

```sql
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON invoices
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);

-- Force RLS even for the table owner role (important! superuser/owner bypasses RLS by default)
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
```

In NestJS, set the tenant context per-request using a Postgres session variable, inside a transaction, via a middleware/interceptor wrapping each request in `SET LOCAL`:

```ts
// tenant.interceptor.ts
async intercept(context: ExecutionContext, next: CallHandler) {
  const req = context.switchToHttp().getRequest();
  const tenantId = req.user.tenantId;
  return from(
    this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL app.current_tenant_id = '${tenantId}'`);
      return next.handle().toPromise(); // simplified; real impl threads tx through request scope
    }),
  );
}
```

Note: Prisma doesn't have native RLS session-variable support — most teams use a raw `SET LOCAL` at the start of each transaction, or switch to a Postgres role-per-request with `SET ROLE`, or use TypeORM's query runner with explicit transactions to guarantee `SET LOCAL` happens on the same connection as the subsequent query. Always use `SET LOCAL` (transaction-scoped) rather than `SET` (session-scoped) to avoid leaking tenant context across pooled connections.

**2. Schema-per-tenant** — each tenant gets its own Postgres schema (`tenant_acme.invoices`). Stronger isolation, easier to export a single tenant's data, but migrations must run per-schema and connection/schema-switching overhead grows with tenant count. Use this only when tenants need hard data isolation (e.g. compliance-heavy clients) or are few in number (dozens, not thousands).

For most ERP/CRM SaaS products with many small tenants, **row-level + RLS** is the pragmatic choice.

---

## 07. Application Security

### Input validation

```bash
npm install class-validator class-transformer
```

```ts
// dto/create-invoice.dto.ts
export class CreateInvoiceDto {
  @IsUUID()
  customerId: string;

  @IsNumber()
  @Min(0)
  amount: number;

  @IsISO8601()
  dueDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
```

```ts
// main.ts
app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
```

`whitelist: true` strips unknown properties; `forbidNonWhitelisted: true` rejects requests containing them (prevents mass-assignment style attacks). For complex conditional schemas, **Zod** (`nestjs-zod` package) is a solid alternative with better TS inference.

### SQL injection prevention

Prisma and TypeORM both parameterize queries by default via their query builders/ORM methods — **never string-interpolate user input into `$queryRawUnsafe` / raw SQL**.

```ts
// SAFE — parameterized
await prisma.$queryRaw`SELECT * FROM invoices WHERE customer_id = ${customerId}`;

// UNSAFE — never do this
await prisma.$queryRawUnsafe(`SELECT * FROM invoices WHERE customer_id = '${customerId}'`);
```

Prisma's tagged-template `$queryRaw` auto-parameterizes; `$queryRawUnsafe` does not and should only ever be used with fully static strings (e.g. dynamic table names from an allowlist, never raw user values).

### XSS prevention in Next.js/React

React escapes interpolated content by default. Risk is concentrated in:
- `dangerouslySetInnerHTML` — only use for trusted/sanitized HTML (e.g. rendering CMS rich-text).
- Rendering user-supplied URLs in `href`/`src` without validating scheme (blocks `javascript:` URIs).

```bash
npm install dompurify isomorphic-dompurify
```

```tsx
import DOMPurify from 'isomorphic-dompurify';

function RichTextBlock({ html }: { html: string }) {
  const clean = DOMPurify.sanitize(html, { ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'a', 'p', 'ul', 'li'] });
  return <div dangerouslySetInnerHTML={{ __html: clean }} />;
}
```

### CSRF protection

If using cookie-based auth (sessions or refresh-token cookies), CSRF matters; if using bearer tokens only (no cookies sent cross-site), CSRF risk is much lower. For cookie-based flows:
- Set refresh/session cookies with `SameSite=Lax` or `Strict` — blocks most cross-site CSRF outright.
- For state-changing requests, additionally implement **double-submit cookie**: server sets a `csrf_token` cookie (readable by JS, not httpOnly) and the client echoes it back in an `X-CSRF-Token` header; server compares the two.

```ts
// csrf.guard.ts (simplified double-submit check)
canActivate(context: ExecutionContext) {
  const req = context.switchToHttp().getRequest();
  const cookieToken = req.cookies['csrf_token'];
  const headerToken = req.headers['x-csrf-token'];
  return !!cookieToken && cookieToken === headerToken;
}
```

### SSRF prevention

Any feature that fetches a URL on the server's behalf (webhooks, "import from URL", PDF rendering from a link) is an SSRF risk. Mitigate with an **allowlist** of permitted hosts/schemes, and explicitly block private IP ranges:

```ts
import { isIP } from 'net';
import dns from 'dns/promises';

const BLOCKED_RANGES = ['127.', '10.', '192.168.', '169.254.', '172.16.']; // expand to full CIDR check in practice

async function assertSafeUrl(urlStr: string) {
  const url = new URL(urlStr);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Scheme not allowed');
  const { address } = await dns.lookup(url.hostname);
  if (BLOCKED_RANGES.some((prefix) => address.startsWith(prefix))) {
    throw new Error('Outbound request to internal address blocked');
  }
}
```

Use a vetted library like `ssrf-req-filter` in production rather than hand-rolling the full CIDR logic.

### CORS configuration (NestJS)

```ts
// main.ts
app.enableCors({
  origin: ['https://app.example.com', 'https://admin.example.com'],
  credentials: true, // required if sending cookies
  methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
});
```

Never use `origin: '*'` together with `credentials: true` — browsers reject it, and it's a bad practice regardless.

### CSP headers (Next.js)

```js
// next.config.js
const cspHeader = `
  default-src 'self';
  script-src 'self' 'unsafe-inline' 'unsafe-eval';
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data: https:;
  connect-src 'self' https://api.example.com;
  frame-ancestors 'none';
`;

module.exports = {
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: cspHeader.replace(/\n/g, ' ') },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};
```

Tighten `script-src`/`style-src` by moving to nonces or hashes once inline scripts are minimized — `unsafe-inline`/`unsafe-eval` above is a pragmatic starting point, not an end state.

### Security headers (helmet for NestJS)

```bash
npm install helmet
```

```ts
// main.ts
import helmet from 'helmet';
app.use(helmet());
```

Sets `X-Content-Type-Options`, `X-DNS-Prefetch-Control`, `Strict-Transport-Security`, removes `X-Powered-By`, etc. out of the box.

### Secrets management

- Local/dev: `.env` + `@nestjs/config` with `ConfigModule.forRoot({ isGlobal: true, validationSchema: joiSchema })` — validate required env vars fail fast at boot.
- Production, solo dev: **Infisical** (self-hostable, free tier, good CLI/SDK) or **Doppler** — sync secrets into GitHub Actions and the VPS without committing them anywhere. Both support `.env` injection (`infisical run -- node dist/main.js`) so app code doesn't change.
- Never commit `.env` — ensure `.gitignore` includes it; use `.env.example` with placeholder keys for onboarding.

### Encryption at rest / in transit

- In transit: terminate TLS at Nginx (Let's Encrypt via `certbot`, auto-renewed) in front of your NestJS app; internal Docker-network traffic between Nginx and app containers can stay plain HTTP since it never leaves the host.
- At rest: enable Postgres data-at-rest encryption via the Hetzner **encrypted volume** option (LUKS) rather than app-level column encryption for most fields. For specific sensitive columns (e.g. SSN/national ID, payment tokens), use application-level field encryption:

```ts
import crypto from 'crypto';

const ALGO = 'aes-256-gcm';
function encryptField(plain: string, key: Buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}
```

Store the encryption key in your secrets manager, never in the DB alongside the ciphertext.

### File upload security

```bash
npm install file-type
```

```ts
import { fromBuffer } from 'file-type';

@Post('upload')
@UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } })) // 10MB cap
async upload(@UploadedFile() file: Express.Multer.File) {
  const detected = await fromBuffer(file.buffer);
  const allowed = ['image/png', 'image/jpeg', 'application/pdf'];
  if (!detected || !allowed.includes(detected.mime)) {
    throw new BadRequestException('Unsupported or spoofed file type');
  }
  // store outside webroot / in object storage, never execute uploaded files
}
```

Don't trust the client-supplied MIME type or extension — always sniff actual file bytes (`file-type` reads magic numbers). For user-facing uploads at any real volume, run them through **ClamAV** (`clamscan` via `clamdscan` daemon, or the `clamav` Docker image) before making them available for download. Store uploads outside the application directory (S3-compatible object storage like Hetzner Object Storage, or a dedicated volume) — never let user uploads land in a path your web server will execute as code.

### Dependency scanning

```bash
npm audit               # built-in, run in CI
npm audit fix
```

- **Dependabot**: enable in GitHub repo settings → Security → Dependabot alerts + "Dependabot version updates" with a `.github/dependabot.yml` for automatic weekly PRs bumping vulnerable deps.
- **Snyk**: `npx snyk test` locally or as a GitHub Action step (`snyk/actions/node@master`) for deeper vulnerability DB coverage and license checks.

### SAST

**Semgrep** is the pragmatic free choice for a solo dev — no infra to run, has a solid default ruleset for Node/TS:

```bash
pip install semgrep
semgrep --config auto .
```

Add as a GitHub Actions step to fail CI on high-severity findings.

### PII protection

- Minimize collection — only store what the business process requires.
- Mask PII in logs and non-prod environments (see log redaction below).
- Encrypt sensitive fields (national ID, payment details) at the application layer as shown above.
- Apply least-privilege DB access (next section) so PII-containing tables aren't broadly readable.

### Log redaction (pino)

```bash
npm install pino nestjs-pino
```

```ts
// app.module.ts
LoggerModule.forRoot({
  pinoHttp: {
    redact: {
      paths: [
        'req.headers.authorization',
        'req.body.password',
        'req.body.creditCard',
        '*.password',
        '*.token',
        '*.ssn',
      ],
      censor: '[REDACTED]',
    },
  },
});
```

### Least privilege (DB users / API keys)

```sql
-- App's runtime DB role: no DDL rights, only what the app needs
CREATE ROLE app_runtime WITH LOGIN PASSWORD '...';
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
-- Migrations run under a separate, more privileged role used only by CI, never by the running app
```

Scope API keys/service accounts to the minimum required actions (e.g. a Stripe restricted key with only payment-read, not full account access); rotate keys on a schedule and immediately on suspected leak; never reuse the same DB credential across environments (dev/staging/prod).

---

## 08. Frontend Engineering

### Component architecture (feature-based structure)

```
src/
  app/                      # Next.js App Router routes
    (dashboard)/
      invoices/
        page.tsx
        [id]/page.tsx
        loading.tsx
        error.tsx
  features/
    invoices/
      components/
        InvoiceTable.tsx
        InvoiceForm.tsx
      hooks/
        useInvoices.ts
        useCreateInvoice.ts
      api/
        invoices.api.ts      # fetch functions
      types.ts
    customers/
      ...
  components/ui/             # shadcn/ui primitives, shared across features
  lib/                       # generic utilities (cn, formatters, axios instance)
```

Group by feature/domain, not by technical layer (`components/`, `hooks/`, `services/` at the top level scales poorly past a few screens).

### Design system

```bash
npx shadcn@latest init
npx shadcn@latest add button dialog input form table
```

shadcn/ui + Tailwind gives you ownable, copy-in component source (not an opaque npm dependency), which is valuable for a solo dev who needs to customize deeply over time. Keep a `tailwind.config.ts` with a defined design-token scale (spacing, colors, radii) shared across all projects.

### State management

- **Zustand** or **Jotai** — default choice for client UI state (modal open/closed, selected filters, multi-step wizard state). Minimal boilerplate, no provider hell.
- **Redux (Toolkit)** — only justify when you need time-travel debugging, complex middleware chains, or a large team needs strict conventions. For a solo dev, this is usually unnecessary overhead.

```ts
// store/useInvoiceFilterStore.ts
import { create } from 'zustand';

interface InvoiceFilterState {
  status: string | null;
  setStatus: (status: string | null) => void;
}

export const useInvoiceFilterStore = create<InvoiceFilterState>((set) => ({
  status: null,
  setStatus: (status) => set({ status }),
}));
```

### Server state (TanStack Query)

```bash
npm install @tanstack/react-query
```

```tsx
// lib/query-client.tsx
'use client';
export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: 1 } },
  }));
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
```

```ts
// features/invoices/hooks/useInvoices.ts
export function useInvoices(filters: InvoiceFilters) {
  return useQuery({
    queryKey: ['invoices', filters],
    queryFn: () => invoicesApi.list(filters),
  });
}
```

Use TanStack Query (or SWR as a lighter alternative) for *anything fetched from your API* — don't hand-roll `useEffect` + `useState` fetch logic; you lose caching, dedup, and refetch-on-focus for free otherwise.

### SSR/CSR/SSG/ISR choice per page

| Page type | Strategy | Why |
|---|---|---|
| Marketing/landing pages | SSG (`generateStaticParams`, no revalidate) | Fully static, cache at CDN |
| Blog/docs content | ISR (`revalidate: 3600`) | Content changes occasionally |
| Dashboard/authenticated pages | CSR via Client Components + TanStack Query | Per-user data, no SEO need, avoids over-fetching on server |
| Product listing (e-commerce) | ISR with on-demand revalidation (`revalidatePath` on product update) | SEO matters, data changes on writes not on every request |
| Checkout/cart | CSR | Highly dynamic, session-specific, no SEO value |

Default to Server Components for static/shared layout and data-fetching shells; drop to Client Components only where interactivity (`useState`, event handlers, browser APIs) is required.

### Form validation (react-hook-form + zod)

```bash
npm install react-hook-form zod @hookform/resolvers
```

```tsx
const invoiceSchema = z.object({
  customerId: z.string().uuid(),
  amount: z.number().positive(),
  dueDate: z.string().datetime(),
});
type InvoiceFormValues = z.infer<typeof invoiceSchema>;

function InvoiceForm() {
  const form = useForm<InvoiceFormValues>({ resolver: zodResolver(invoiceSchema) });
  const onSubmit = form.handleSubmit((values) => createInvoice.mutate(values));
  return <form onSubmit={onSubmit}>...</form>;
}
```

Share the same Zod schema (or a derived subset) between frontend form validation and backend DTO validation to avoid drift — extract schemas into a shared package/folder if frontend and backend are in a monorepo.

### Error boundaries (App Router)

```tsx
// app/(dashboard)/invoices/error.tsx
'use client';
export default function InvoiceError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { Sentry.captureException(error); }, [error]);
  return (
    <div className="p-6">
      <p>Something went wrong loading invoices.</p>
      <button onClick={reset}>Try again</button>
    </div>
  );
}
```

### Loading/empty states

```tsx
// app/(dashboard)/invoices/loading.tsx
export default function Loading() {
  return <InvoiceTableSkeleton rows={10} />;
}
```

Build dedicated `*Skeleton` components mirroring the real layout's shape (not a generic spinner) to reduce perceived load time and layout shift. For empty results (no data, not loading), render a distinct empty-state component with a call-to-action rather than a blank table.

### Optimistic updates (TanStack Query)

```ts
const queryClient = useQueryClient();
const updateInvoice = useMutation({
  mutationFn: invoicesApi.update,
  onMutate: async (updated) => {
    await queryClient.cancelQueries({ queryKey: ['invoices'] });
    const previous = queryClient.getQueryData(['invoices']);
    queryClient.setQueryData(['invoices'], (old: Invoice[]) =>
      old.map((inv) => (inv.id === updated.id ? { ...inv, ...updated } : inv)),
    );
    return { previous };
  },
  onError: (_err, _updated, context) => {
    queryClient.setQueryData(['invoices'], context?.previous); // rollback
  },
  onSettled: () => queryClient.invalidateQueries({ queryKey: ['invoices'] }),
});
```

### Request cancellation

```ts
// axios
const controller = new AbortController();
axios.get('/api/invoices', { signal: controller.signal });
controller.abort();

// TanStack Query passes an AbortSignal automatically into queryFn
useQuery({
  queryKey: ['invoices', id],
  queryFn: ({ signal }) => fetch(`/api/invoices/${id}`, { signal }).then((r) => r.json()),
});
```

### Code splitting / lazy loading

```tsx
import dynamic from 'next/dynamic';

const InvoicePdfPreview = dynamic(() => import('@/features/invoices/components/InvoicePdfPreview'), {
  ssr: false,
  loading: () => <Skeleton className="h-96" />,
});
```

Use `dynamic()` for heavy, rarely-used components (rich text editors, PDF viewers, charting libraries) to keep the initial bundle small.

### Image optimization

```tsx
import Image from 'next/image';

<Image src={product.imageUrl} alt={product.name} width={400} height={300} sizes="(max-width: 768px) 100vw, 400px" priority={false} />
```

Use `priority` only for above-the-fold hero images; configure `remotePatterns` in `next.config.js` for external image hosts (e.g. your object storage domain).

### Accessibility basics

- Use semantic HTML (`<button>` not `<div onClick>`, `<nav>`, `<main>`, proper heading hierarchy).
- Label all form inputs (`<label htmlFor>` or `aria-label`).
- Test with `axe-core`: `npm install -D @axe-core/react` and run in dev, or use `jest-axe` in component tests.
- Ensure focus states are visible (don't globally `outline: none` without a replacement).

### Responsive design (Tailwind)

Use Tailwind's mobile-first breakpoints (`sm:`, `md:`, `lg:`, `xl:`) consistently; design mobile layout first, then add breakpoint overrides, rather than the reverse.

### i18n (next-intl)

```bash
npm install next-intl
```

```ts
// i18n/request.ts
export default getRequestConfig(async ({ locale }) => ({
  messages: (await import(`../messages/${locale}.json`)).default,
}));
```

Given Vu's Vietnamese/English bilingual context, structure message files as `messages/vi.json` and `messages/en.json` from day one even for internal tools — retrofitting i18n later is far more work.

### SEO (Metadata API)

```tsx
// app/products/[slug]/page.tsx
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await getProduct(params.slug);
  return {
    title: `${product.name} | Store`,
    description: product.shortDescription,
    openGraph: { images: [product.imageUrl] },
  };
}
```

### Core Web Vitals

```tsx
// app/layout.tsx or a dedicated component
export function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    // send to your own /api/vitals endpoint, or:
    if (window.gtag) window.gtag('event', metric.name, { value: metric.value });
  });
  return null;
}
```

Alternative: `npm install web-vitals` for manual instrumentation, or deploy on Vercel for built-in Analytics — but since this stack targets self-hosted Hetzner, piping `useReportWebVitals` into your own logging/analytics endpoint (or a free tier of Plausible/Umami) is more consistent with the deployment model.

### Feature flags

Simplest viable approach for a solo dev: a `feature_flags` Postgres table (`key`, `enabled`, `tenant_id nullable`, `rollout_percentage`) read through a cached NestJS endpoint, consumed via a `useFeatureFlag(key)` hook backed by TanStack Query with a short `staleTime`. Graduate to **Unleash** (self-hostable, Docker image available) or **PostHog** feature flags only once you need percentage rollouts, A/B testing, or flag targeting rules beyond simple booleans.

### Frontend error monitoring (Sentry)

```bash
npx @sentry/wizard@latest -i nextjs
```

This scaffolds `sentry.client.config.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`, and wraps `next.config.js` with `withSentryConfig`. Set `NEXT_PUBLIC_SENTRY_DSN` in env; configure `tracesSampleRate` (e.g. 0.1 in production to control cost) and `replaysSessionSampleRate` for session replay on errors.

---

## 09. Caching Strategy

### Redis setup with NestJS (cache-aside)

```bash
npm install @nestjs/cache-manager cache-manager cache-manager-redis-yet
```

```ts
// app.module.ts
CacheModule.registerAsync({
  isGlobal: true,
  useFactory: async (config: ConfigService) => ({
    store: await redisStore({
      socket: { host: config.get('REDIS_HOST'), port: config.get('REDIS_PORT') },
      ttl: 60_000, // default TTL, ms
    }),
  }),
  inject: [ConfigService],
});
```

```ts
// cache-aside pattern, manual (more control than @Cacheable decorator for complex keys)
@Injectable()
export class InvoicesService {
  constructor(@Inject(CACHE_MANAGER) private cache: Cache, private prisma: PrismaService) {}

  async getInvoice(id: string, tenantId: string) {
    const cacheKey = `tenant:${tenantId}:invoice:${id}`;
    const cached = await this.cache.get<Invoice>(cacheKey);
    if (cached) return cached;

    const invoice = await this.prisma.invoice.findUniqueOrThrow({ where: { id } });
    await this.cache.set(cacheKey, invoice, 300_000); // 5 min TTL
    return invoice;
  }

  async updateInvoice(id: string, tenantId: string, data: UpdateInvoiceDto) {
    const updated = await this.prisma.invoice.update({ where: { id }, data });
    await this.cache.del(`tenant:${tenantId}:invoice:${id}`); // invalidate on write
    return updated;
  }
}
```

### TTL strategy

- Reference/rarely-changing data (product categories, settings): long TTL (hours).
- Frequently-read, occasionally-written entities (invoice detail, user profile): short-medium TTL (1–10 min) + explicit invalidation on write.
- Never cache anything feeding a transactional decision (see below) — compute it live instead.

### Cache invalidation patterns

- **Key-based**: delete the specific key(s) affected by a write (as above) — simplest, works well with cache-aside.
- **Event-driven**: on domain events (e.g. `InvoiceUpdated`), publish via BullMQ events or an in-process EventEmitter, and have a listener invalidate all related cache keys (including list/aggregate views, not just the single entity):

```ts
@OnEvent('invoice.updated')
async handleInvoiceUpdated(payload: { id: string; tenantId: string }) {
  await this.cache.del(`tenant:${payload.tenantId}:invoice:${payload.id}`);
  await this.cache.del(`tenant:${payload.tenantId}:invoices:list`); // broader list cache
}
```

### Cache key design conventions

Use a consistent, hierarchical, colon-delimited pattern: `{tenant}:{entity}:{id}:{variant}`, e.g. `tenant:abc123:invoice:456`, `tenant:abc123:invoices:list:status=paid:page=2`. Include every parameter that affects the cached payload in the key (filters, pagination, locale) to avoid cache poisoning across different request variants.

### Cache stampede prevention

Use a **distributed lock** so only one process recomputes an expensive/expired key while others wait or serve stale data:

```ts
async getWithLock<T>(key: string, compute: () => Promise<T>, ttlMs = 60_000): Promise<T> {
  const cached = await this.cache.get<T>(key);
  if (cached) return cached;

  const lockKey = `lock:${key}`;
  const acquired = await this.redisClient.set(lockKey, '1', 'NX', 'PX', 5000);
  if (!acquired) {
    await new Promise((r) => setTimeout(r, 100));
    return this.getWithLock(key, compute, ttlMs); // retry briefly
  }
  try {
    const fresh = await compute();
    await this.cache.set(key, fresh, ttlMs);
    return fresh;
  } finally {
    await this.redisClient.del(lockKey);
  }
}
```

For read-heavy endpoints, **stale-while-revalidate** is often simpler: serve the stale cached value immediately while kicking off an async background refresh.

### HTTP caching (Next.js API routes / static assets)

```ts
// app/api/public-products/route.ts
export async function GET() {
  const products = await getPublicProducts();
  return NextResponse.json(products, {
    headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60' },
  });
}
```

Use `ETag`/`If-None-Match` for conditional requests on larger payloads via Nginx or a middleware that hashes the response body.

### CDN (Cloudflare in front of VPS)

Put Cloudflare in front of your Hetzner Nginx for: DDoS absorption, edge caching of static assets/images, and free TLS. Configure **Page Rules / Cache Rules** to cache `/static/*`, `/_next/static/*` aggressively (`Cache Everything`, long TTL — these are content-hashed and safe to cache forever), while bypassing cache for `/api/*` and authenticated routes.

### Client-side caching (TanStack Query)

Already covered in §08 — `staleTime`/`gcTime` config controls how long data is considered fresh client-side before refetch, reducing redundant network calls independent of server-side Redis caching.

### Measuring cache hit ratio

```bash
redis-cli INFO stats | grep keyspace
# keyspace_hits / (keyspace_hits + keyspace_misses) = hit ratio
```

Track this over time (export to Prometheus via `redis_exporter` if you have Grafana set up) to validate TTL/key design decisions.

### Cache consistency approaches

- **Write-through invalidation** (shown above) — simplest, consistent within milliseconds, recommended default.
- **Write-behind/async** — only for high-write-volume, eventually-consistent-tolerant data (e.g. view counters); not appropriate for business-critical entities.

### Eviction policy (`maxmemory-policy`)

```conf
# redis.conf
maxmemory 512mb
maxmemory-policy allkeys-lru
```

`allkeys-lru` is a sane default for a mixed cache workload. Use `volatile-lru` if you also store non-expiring data (e.g. BullMQ job data, session state) in the same Redis instance and want eviction to only touch keys with a TTL set — **strongly prefer running a separate Redis instance/DB-index for cache vs. for BullMQ/session data** so eviction pressure never touches your job queue.

### What NOT to cache

**Never cache account balances, inventory counts, or payment status when the value will drive a transactional decision** (e.g. "is there stock to sell this item", "has this invoice been paid", "what's the user's current balance before a withdrawal"). Always read these live from Postgres inside the transaction that acts on them. Caching these for *display* purposes with a clear "as of" staleness indicator is fine; using a cached value to authorize a write is a correctness and security bug (overselling inventory, double-spending a balance).

---

## 10. Background Jobs & Messaging

### Queue + worker setup (BullMQ + NestJS)

```bash
npm install @nestjs/bullmq bullmq
```

```ts
// app.module.ts
BullModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    connection: { host: config.get('REDIS_HOST'), port: config.get('REDIS_PORT') },
  }),
  inject: [ConfigService],
});
BullModule.registerQueue({ name: 'email' });
```

```ts
// email.producer.ts
@Injectable()
export class EmailProducer {
  constructor(@InjectQueue('email') private emailQueue: Queue) {}

  async sendWelcomeEmail(userId: string) {
    await this.emailQueue.add(
      'welcome-email',
      { userId },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000, // keep last 1000 for inspection
        removeOnFail: false,    // keep failed jobs for DLQ inspection
      },
    );
  }
}
```

```ts
// email.processor.ts
@Processor('email', { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  async process(job: Job<{ userId: string }>): Promise<void> {
    await this.mailService.sendWelcome(job.data.userId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Job ${job.id} failed: ${err.message}`);
  }
}
```

### Job scheduling (repeatable/cron-like)

```ts
await this.emailQueue.add(
  'daily-digest',
  {},
  { repeat: { pattern: '0 8 * * *', tz: 'Asia/Ho_Chi_Minh' } }, // 8am daily
);
```

For app-wide scheduled tasks unrelated to queue workloads, `@nestjs/schedule`'s `@Cron()` decorator is simpler; use BullMQ repeatable jobs when the scheduled work itself needs retry/concurrency/monitoring.

### Retry configuration

Set `attempts` + `backoff` per job type based on failure cost: transient (API rate limits, network blips) → more attempts with exponential backoff; jobs with side effects that must not double-fire (e.g. charging a card) → fewer attempts plus idempotency keys (below).

### Dead letter queue pattern

BullMQ doesn't have a built-in DLQ, but you can implement one: when a job exhausts `attempts`, move it to a dedicated `*-dlq` queue for manual inspection/replay.

```ts
@OnWorkerEvent('failed')
async onFailed(job: Job, err: Error) {
  if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await this.dlqQueue.add('failed-email', { originalJob: job.data, error: err.message, jobId: job.id });
  }
}
```

Build a small admin endpoint/Bull Board action to inspect and re-enqueue DLQ items after fixing the root cause.

### Job idempotency

Use a caller-supplied or deterministically-derived **idempotency key**, store it with the result, and short-circuit duplicate processing:

```ts
async process(job: Job<{ idempotencyKey: string; orderId: string }>) {
  const existing = await this.prisma.processedJob.findUnique({ where: { idempotencyKey: job.data.idempotencyKey } });
  if (existing) return existing.result; // already processed — safe to no-op

  const result = await this.chargeCard(job.data.orderId);
  await this.prisma.processedJob.create({ data: { idempotencyKey: job.data.idempotencyKey, result } });
  return result;
}
```

This matters because BullMQ (like most queue systems) gives **at-least-once** delivery — a job can be retried or re-delivered after a crash even if it actually completed.

### Job prioritization

```ts
await queue.add('send-email', data, { priority: 1 }); // lower number = higher priority in BullMQ
```

Use sparingly — a separate queue per priority tier (`email-urgent`, `email-bulk`) with different worker concurrency is often clearer than fine-grained priority numbers across many job types.

### Job timeout

BullMQ doesn't have a native per-job timeout option on `add()` — implement it inside the processor:

```ts
async process(job: Job) {
  return Promise.race([
    this.doWork(job),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Job timed out')), 30_000)),
  ]);
}
```

### Queue monitoring (Bull Board)

```bash
npm install @bull-board/api @bull-board/express
```

```ts
// main.ts
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');
createBullBoard({
  queues: [new BullMQAdapter(emailQueue), new BullMQAdapter(dlqQueue)],
  serverAdapter,
});
app.use('/admin/queues', serverAdapter.getRouter());
```

Protect this route behind auth (admin role guard or Nginx basic-auth) since it exposes job payloads.

### Concurrency control

```ts
@Processor('email', { concurrency: 5 }) // 5 jobs processed in parallel per worker instance
```

Tune based on downstream resource limits (e.g. SMTP provider rate limits, DB connection pool size) — not just CPU. Run dedicated worker processes (`node dist/worker.js`) separate from the HTTP API process in production so job processing doesn't compete with request handling; scale each independently via separate Docker Compose services.

### Pub/sub pattern

For simple fire-and-forget notifications across services, **Redis pub/sub** (`ioredis`'s `publish`/`subscribe`) is lightweight but has no persistence/replay — a subscriber offline at publish time misses the message. For anything requiring durability, use **BullMQ events** (`QueueEvents` class) or just a proper queue/job instead of raw pub/sub.

```ts
const queueEvents = new QueueEvents('email');
queueEvents.on('completed', ({ jobId }) => console.log(`${jobId} completed`));
```

### Event ordering

BullMQ does not guarantee strict ordering across concurrent workers. If ordering matters for a given entity (e.g. all events for order #123 must apply in sequence), use a **single queue with concurrency 1 per partition key** — e.g. route jobs by `orderId` hash into one of N queues, each processed with concurrency 1, so events for the same entity always land on the same queue and process sequentially.

### Transactional Outbox pattern

Prevents the classic "DB write succeeded but the event publish failed" dual-write problem.

```sql
CREATE TABLE outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type TEXT NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX idx_outbox_unsent ON outbox (created_at) WHERE sent_at IS NULL;
```

```ts
// within the SAME db transaction as the business write
await this.prisma.$transaction(async (tx) => {
  const order = await tx.order.create({ data: orderData });
  await tx.outbox.create({
    data: {
      aggregateType: 'Order',
      aggregateId: order.id,
      eventType: 'OrderCreated',
      payload: { orderId: order.id, total: order.total },
    },
  });
  return order;
});
```

```ts
// relay worker — runs on an interval (BullMQ repeatable job) or triggered via Postgres LISTEN/NOTIFY
@Cron('*/5 * * * * *') // every 5s
async relayOutboxEvents() {
  const pending = await this.prisma.outbox.findMany({ where: { sentAt: null }, take: 100, orderBy: { createdAt: 'asc' } });
  for (const event of pending) {
    await this.emailQueue.add(event.eventType, event.payload); // publish to BullMQ (or external broker)
    await this.prisma.outbox.update({ where: { id: event.id }, data: { sentAt: new Date() } });
  }
}
```

This guarantees the event is eventually published if and only if the business transaction committed, since both writes happen atomically in Postgres.

### Consumer deduplication

Because outbox relay + at-least-once queue delivery can both cause duplicate delivery, consumers should dedupe by event id:

```sql
CREATE TABLE processed_events (
  event_id UUID PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

```ts
async handleOrderCreated(event: { id: string; orderId: string }) {
  const alreadyProcessed = await this.prisma.processedEvents.findUnique({ where: { eventId: event.id } });
  if (alreadyProcessed) return; // dedupe — no-op

  await this.sendConfirmationEmail(event.orderId);
  await this.prisma.processedEvents.create({ data: { eventId: event.id } });
}
```

Combine with the job idempotency pattern above — the outbox row's `id` can serve directly as the idempotency/event key passed through to the BullMQ job.
