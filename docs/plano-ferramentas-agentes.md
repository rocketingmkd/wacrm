# Plano: ferramentas dos agentes de IA

Item 2 das decisões de 04/12 (modelo Arco CRM: Ferramentas com risco, Política, Execuções, Teste).
Situação: aprovado em 08/12. **Fases 1 e 2 publicadas** em 08/12 (migração 082 aplicada). Falta o teste com IA real; depois vem a fase 3.

## Como é hoje

- `src/lib/ai/providers/anthropic.ts` e `openai.ts` só devolvem texto.
- O agente "age" por marcadores no texto, lidos em `src/lib/ai/generate.ts`: transferir, anotar, agendar e passar para humano.
- As ações do CRM (etiquetas, campos, negócios, webhook, encerrar) estão dentro de `src/lib/automations/engine.ts`.

## Regras de segurança

O texto do cliente chega ao modelo, então um cliente pode tentar convencê-lo a fazer algo indevido.

1. A ferramenta só age no **contato e na conversa atuais**. A IA nunca informa conta, contato ou conversa; o servidor define.
2. Toda entrada é validada no servidor (etiqueta existente, etapa do funil da conta, campo permitido).
3. **Enviar mensagem e passar para humano não são ferramentas.** Continuam no fluxo atual.
4. Ferramenta desligada não é oferecida ao modelo, e o servidor recusa se for chamada.
5. Todo agente começa com **todas desligadas**.
6. Limite de chamadas por turno, para não haver repetição sem fim.
7. Toda chamada fica registrada, com sucesso, recusa ou erro.

## Ferramentas

| Ferramenta | O que faz | Risco | Fase |
|---|---|---|---|
| ver_contato | Lê dados, etiquetas e negócios do contato | Seguro | 1 |
| adicionar_etiqueta | Marca o contato com etiqueta já existente | Atenção | 1 |
| atualizar_campo | Preenche nome, e-mail ou campo personalizado | Atenção | 1 |
| criar_negocio | Abre negócio no funil | Atenção | 1 |
| mover_negocio | Muda a etapa do negócio | Atenção | 1 |
| remover_etiqueta | Remove etiqueta | Atenção | depois |
| encerrar_conversa | Fecha a conversa | Crítico | 3 |
| chamar_webhook | Envia dados para fora | Crítico | 3 |

Agendamento continua com o marcador atual, que já funciona. Migrar para ferramenta só depois que as outras estiverem estáveis.

Mover negócio pode disparar automações e eventos de conversão (Meta e Google). A fase 1 precisa conferir esses gatilhos antes de ligar a ferramenta.

## Fases

Cada fase funciona e pode ir para produção sozinha.

### Fase 1: motor
- Catálogo de ferramentas em código (nome, descrição, risco, validação, execução).
- Ações extraídas do `engine.ts`, para automação e agente usarem o mesmo código. Testes antes de extrair.
- Chamada de ferramentas nos dois provedores (OpenAI e Anthropic).
- Migração 082: ferramentas ligadas por agente e registro de execuções, com RLS.
- Sem ferramenta ligada, o agente se comporta exatamente como hoje.

### Fase 2: telas
- Aba **Ferramentas** no agente: liga e desliga, com o nível de risco.
- Aba **Execuções**: o que foi feito, quando, em qual conversa e com qual resultado.
- Aba **Teste**: mostra o que o agente faria, **sem alterar dados**.

### Fase 3: política e aprovação
- **Política** por nível de risco: automático, pedir aprovação ou bloqueado.
- Fila de aprovação para um humano aceitar ou recusar.
- Só então entram as ferramentas críticas.

O **Copiloto geral** vem depois da fase 3, usando o mesmo catálogo.

## Como validar

- Testes do catálogo, das recusas (outro contato, ferramenta desligada, entrada inválida) e dos dois provedores com respostas simuladas.
- Um teste com chave de IA real gasta crédito: só com autorização.
- Migração aplicada em produção antes do deploy, só com autorização.

## Decisões tomadas

1. Fase 1 com as cinco ferramentas.
2. As de nível Atenção executam sozinhas, com registro.

## Travas acrescentadas na fase 1

- Etapa com regra de conversão ativa não aparece para a IA (não envia evento ao Meta ou Google).
- Funil do Kanban automático da IA fica fora (a resposta seguinte desfaria o movimento).
- Funil de agendamento fica fora.
- Negócio criado pela IA não tem valor e não duplica um já aberto no mesmo funil.
- Rascunho de resposta não usa ferramentas.

## Telas (fase 2)

Em Agentes de IA, na tela própria do agente, em `/agents/<id>` (só admin):

- **Ferramentas**: cada chave salva na hora.
- **Execuções**: as 50 mais recentes, com atalho para a conversa.
- **Teste**: chat com o agente como está salvo. As ações são só simuladas, com as mesmas regras de entrada, sem gravar nem registrar nada. O Playground faz o mesmo.

A simulação não tem contato real: não sabe se ele já tem negócio em aberto, etiqueta ou dado preenchido.
