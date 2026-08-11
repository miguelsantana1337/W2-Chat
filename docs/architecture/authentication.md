# Autenticação e sessão — decisão DEC-001

## Decisão

O W2 Chat usa Supabase Auth como provedor de identidade da V1. O navegador conversa apenas com rotas same-origin do backend; a chave `service_role` e os tokens de sessão nunca entram no JavaScript da aplicação.

## Sessão

- access token e refresh token ficam em cookies `HttpOnly`, `SameSite=Lax` e `Secure` em produção;
- o backend valida o access token com `getUser()` e usa o refresh token somente quando necessário;
- logout tenta revogar a sessão global no provedor e sempre limpa cookies locais;
- sessão inválida ou expirada retorna `401` estável;
- mutações de autenticação e `/internal/*` exigem `Origin` same-origin/configurada;
- cadastro, login, recuperação e logout geram auditoria sanitizada com e-mail/IP em HMAC, nunca senha ou token.

## Workspace

O cookie de workspace é apenas uma preferência de contexto. Cada requisição resolve novamente a membership ativa no servidor; alterar o cookie para um UUID externo não concede acesso. Trocar workspace remonta a área privada para descartar estado do tenant anterior.

## Papéis

A matriz canônica fica em `src/domain/authorization.ts`. A UI oculta controles sabidamente proibidos, mas toda decisão de autorização é repetida no backend. Regras estruturais — por exemplo último owner e promoção para owner — também são aplicadas transacionalmente no Postgres.

## Limites conhecidos

A aplicação local precisa das migrations de identidade aplicadas e do Supabase Auth configurado para validar o fluxo completo. O e-mail de convite ainda é entregue manualmente como link de uso único; envio transacional será conectado no sprint comercial previsto pelo spec.
