# Farmácia Brasil – Gestão de Escalas

Sistema web para gestão de escalas de trabalho de todas as filiais da rede: cadastro de filiais
e funcionários, geração automática de escalas mensais, motor de regras trabalhistas e da empresa
configurável, módulo de domingos, remanejamento entre lojas, simulador de dimensionamento e
contratação, calendários, indicadores, exportação PDF/Excel, importação de planilhas, controle de
acesso por perfil e histórico (auditoria) de todas as alterações.

Os dados ficam gravados em banco de dados (SQLite em modo WAL), sem nenhuma informação fictícia
pré-carregada: ao instalar, o sistema começa vazio, só com os cadastros base (funções, turnos, tipos
de escala, regras e feriados). Uma base de demonstração é opcional (`npm run seed:demo`).

## Módulos

| # | Módulo | O que faz |
|---|--------|-----------|
| 1 | Início | Indicadores do mês, alertas (lojas sem escala, conflitos, postos descobertos, contratações), gráfico pessoas × postos por dia, situação por filial, domingos, horas, férias/afastamentos e últimas alterações. |
| 2 | Filiais | Cadastro ilimitado; horários por dia da semana e feriado; matriz de postos mínimos por dia × turno × função (com cópia de outra filial); equipe lotada e compartilhada. |
| 3 | Funcionários | Matrícula, filial de origem, função, tipo de escala (5x2, 6x1 ou outros), jornada, turno padrão/permitidos/preferidos, folgas fixas, dias indisponíveis, limite de domingos, compartilhamento com outras filiais, situação; férias/afastamentos; transferências definitivas e temporárias; calendário individual e histórico de domingos. |
| 4 | Escalas | Geração automática (com simulação antes de gravar), grade por loja (mês/semana), por funcionário, visão geral da rede (mapa de cobertura) e por dia; edição de cada dia com validação em tempo real, travamento, publicação e fechamento do período; exportação PDF/Excel. |
| 5 | Domingos | Cobertura dominical por loja, rodízio com histórico de 26 semanas, funcionários remanejáveis e simulação de fechamento de lojas aos domingos. |
| 6 | Remanejamentos | Balanço de cobertura por loja, déficits e excedentes, sugestões de remanejamento validadas pelas regras, com impacto na loja de origem e de destino, aplicação em um clique. |
| 7 | Simulador | Necessidade de pessoas por filial e função, déficit/excesso, contratações (lojas + reserva técnica para férias/ausências), o que se resolve por remanejamento; cenários (mudança 6x1→5x2, fechar domingos, novas contratações, variação de demanda, absenteísmo), comparação e cenários salvos. |
| 8 | Relatórios | Escala mensal, funcionários, horas, domingos, folgas/ausências, cobertura, conflitos, dimensionamento e remanejamentos, em PDF e Excel. |
| 9 | Configurações | Regras (valor e severidade bloqueio/alerta), funções e substituições, turnos, tipos de escala, feriados (nacionais, RS, municipais, por filial), usuários e permissões, importação de planilhas e histórico de alterações. |

## Regras atendidas pelo motor

Todas são editáveis em **Configurações → Regras**, sem alterar código. Regras de *bloqueio* nunca
são violadas pelo gerador e impedem ajustes manuais (administradores/gestores podem forçar com
justificativa, que fica registrada); regras de *alerta* sinalizam o conflito.

- Jornada diária máxima, horas extras diárias (CLT art. 59) e mensais, jornada semanal contratual.
- Intervalo intrajornada (CLT art. 71: 1h acima de 6h; 15 min entre 4h e 6h; máximo 2h).
- Descanso interjornada de 11h (CLT art. 66).
- Máximo de dias consecutivos de trabalho e folgas semanais conforme o tipo de escala.
- **Domingo trabalhado com folga antes e depois** (regra da empresa), com janelas configuráveis.
- Máximo de domingos consecutivos (Lei 10.101/2000: repouso no domingo ao menos 1 vez a cada 3
  semanas no comércio) e limite mensal de domingos por pessoa.
- Feriado trabalhado gera folga compensatória dentro do prazo configurado.
- Vínculo com a filial, função compatível, filial fechada, restrições de dia e turno, férias e afastamentos.
- Cobertura mínima de postos por loja, dia, turno e função.

### Como a escala é gerada

1. Indisponibilidades (férias, afastamentos, restrições) e dias travados manualmente são preservados.
2. Domingos e feriados: escolhe quem trabalha por rodízio (menos domingos nas últimas 26 semanas),
   respeitando domingos seguidos, limite mensal e a viabilidade das folgas antes/depois.
3. Folgas semanais: quantidade conforme 5x2/6x1, colocadas nos dias de maior folga de cobertura,
   garantindo folga antes e depois de cada domingo trabalhado e o limite de dias consecutivos.
4. Folgas compensatórias de feriados trabalhados.
5. Turnos: preenche primeiro os postos com déficit, respeitando turno padrão/preferências e o descanso de 11h.
6. Substituição por função compatível (ex.: subgerente cobre balconista) e reparo local.
7. Remanejamento automático de funcionários compartilhados de lojas com sobra para lojas com falta.
8. Validação completa; o resultado mostra cobertura, conflitos e postos descobertos.

## Perfis de acesso

| Perfil | Permissões |
|--------|-----------|
| Administrador | Tudo, inclusive usuários. |
| Gestor | Todas as filiais: cadastros, regras, geração/publicação de escalas, remanejamentos, importação, forçar ajustes com justificativa. |
| Supervisor de loja | Funcionários e escalas apenas das filiais vinculadas. |
| Consulta | Somente leitura e relatórios (todas ou algumas filiais). |

## Instalação

Requisitos: Node.js 20 ou superior.

```bash
npm install
```

```bash
npm run build
```

```bash
ADMIN_EMAIL=admin@suaempresa.com.br ADMIN_PASSWORD='uma-senha-forte' npm start
```

Acesse `http://localhost:3000`. No primeiro acesso o sistema pede a troca da senha do administrador.
Sem `ADMIN_EMAIL`/`ADMIN_PASSWORD`, o usuário inicial é `admin@farmaciabrasil.local` / `admin123`
(troca obrigatória no primeiro login).

Base de demonstração opcional (6 filiais, 80 funcionários) para conhecer o sistema:

```bash
npm run seed:demo
```

### Variáveis de ambiente

| Variável | Padrão | Uso |
|----------|--------|-----|
| `PORT` | `3000` | Porta HTTP. |
| `DATA_DIR` | `./data` | Pasta do banco de dados (e do segredo JWT gerado). |
| `DB_FILE` | `$DATA_DIR/escalas.db` | Caminho do arquivo do banco. |
| `JWT_SECRET` | gerado e salvo em `$DATA_DIR/.jwt_secret` | Segredo de assinatura das sessões. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | ver acima | Administrador criado na primeira execução. |
| `BACKUP_DIR` / `BACKUP_KEEP` | `$DATA_DIR/backups` / `30` | Destino e retenção do `npm run backup`. |

### Docker

```bash
docker build -t escalas-farmacia .
```

```bash
docker run -d -p 3000:3000 -v escalas-dados:/data -e ADMIN_EMAIL=admin@suaempresa.com.br -e ADMIN_PASSWORD='uma-senha-forte' escalas-farmacia
```

### Backup

Cópia consistente, pode rodar com o sistema em uso (agende diariamente, por exemplo no cron):

```bash
npm run backup
```

Para restaurar, pare o sistema e substitua `data/escalas.db` pela cópia desejada.

## Importação de planilhas

Em **Configurações → Importação** há modelos Excel para funcionários, filiais e escalas (formato
lista ou grade mês × funcionário). Toda importação pode ser validada antes (simulação, sem gravar),
mostra os erros por linha e fica registrada no histórico.

## Desenvolvimento

```bash
npm run dev
```

```bash
npm run dev:client
```

O cliente (Vite, porta 5173) encaminha `/api` para o servidor na porta 3000.

Testes automatizados (motor de escalas em três meses seguidos, regra de domingos, rodízio,
preservação de ajustes, simulador, permissões, bloqueio de ajustes e exportações):

```bash
npm test
```

## Arquitetura

```
server/
  index.js              Express: segurança, rotas /api, SPA, transferências agendadas
  db/                   schema.sql, migrações, cadastros e regras padrão
  middleware/auth.js    JWT, perfis e permissões, escopo por filial
  lib/                  datas, feriados (Páscoa, RS), contexto de cálculo, horários, auditoria
  services/
    scheduler.js        gerador automático de escalas
    validator.js        motor de regras e matriz de cobertura
    sundays.js          módulo de domingos
    reallocation.js     déficits, excedentes e sugestões de remanejamento
    simulator.js        dimensionamento e cenários
    exporter.js         PDF (pdfkit) e Excel (exceljs)
    importer.js         importação de planilhas
  routes/               API REST por módulo
  scripts/              seed-demo.js, backup.js
  tests/                node --test
client/                 React 19 + Vite + React Router + Recharts
```

Banco: SQLite (arquivo único, transações ACID, chaves estrangeiras). Todas as alterações de escala,
cadastros, regras e usuários ficam no histórico (`audit_log`) com usuário, data, antes e depois.
