# ADR-001 — Motor de fluxos orientado a dados

**Status:** Aceita para planejamento  
**Data:** 2026-08-11  
**Decisores:** Tech Lead e Product Owner  
**Relacionados:** `FR-FLOW-*`, `FR-AUT-*`, `US-063`, `US-071`–`US-105`

## Contexto

O código atual representa uma automação específica de sorteio. A plataforma precisa permitir que o cliente componha conversas sem deploy de código, preservando determinismo, auditoria, versões e recuperação depois de falhas.

Transformar cada fluxo em código gerado ou aceitar JavaScript do cliente aumentaria risco operacional e de segurança. Armazenar apenas o desenho do canvas sem um contrato de execução também criaria divergência entre editor e runtime.

## Decisão

Adotar um motor orientado a grafo de dados com:

- draft editável separado de versões publicadas imutáveis;
- catálogo fechado e versionado de tipos de nó;
- schema de configuração e portas por tipo/versão;
- validação estrutural e semântica antes da publicação;
- snapshot canônico/atômico do grafo publicado;
- execução fixada à versão desde o início;
- ledger append-only de transições e efeitos;
- variáveis tipadas por escopo;
- adapters para efeitos externos;
- limites de tamanho, profundidade, passos e ciclo;
- simulador que usa a mesma semântica do runtime, trocando apenas adapters/efeitos.

O runtime interpreta o grafo. Não executa código arbitrário fornecido pelo cliente.

## Consequências positivas

- publicação e rollback são reproduzíveis;
- execuções antigas não mudam quando o draft muda;
- o builder e a API compartilham schemas;
- novos nós podem ser adicionados com versão/migração explícitas;
- simulação, testes e diagnóstico usam o mesmo contrato;
- segurança e custo possuem limites aplicáveis.

## Custos e limitações

- exige catálogo e migrations de schema de nós;
- nem toda lógica arbitrária caberá na V1;
- runtime precisa suportar compatibilidade com versões antigas;
- mudança de nó publicado não pode ser uma edição destrutiva;
- UI complexa não deve definir semântica por conta própria.

## Alternativas rejeitadas

1. **Código hardcoded por automação:** não escala para personalização sem deploy.
2. **Gerar/executar JavaScript por cliente:** amplia sandboxing, abuso e suporte além da V1.
3. **BPMN completo:** poderoso, mas pesado para o caso low-ticket e para o time atual.
4. **Mutar o grafo publicado:** torna execução e auditoria não reproduzíveis.

## Invariantes de validação

- `AT-BUILDER-002`, `AT-BUILDER-003`, `AT-BUILDER-004`;
- `AT-RUNTIME-001` a `AT-RUNTIME-011`;
- grafo canônico igual produz o mesmo trace no simulador para o mesmo input/seed;
- execução nunca consulta o draft mutável.

## Reavaliar quando

- um canal exigir semântica incompatível com adapters/capabilities;
- o catálogo ultrapassar limites de manutenção;
- surgir requisito real de extensões de terceiros;
- performance medida do interpretador não atingir o perfil V1 mesmo após otimização.

