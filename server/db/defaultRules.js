'use strict';
/**
 * Regras padrão do sistema. Ficam na tabela `rules` e são editáveis pela tela
 * Configurações → Regras, sem alteração de código.
 *
 * severity:
 *   bloqueio – a validação impede salvar o ajuste manual e o gerador nunca viola.
 *   alerta   – permite, mas gera alerta/conflito visível.
 *   info     – apenas parâmetro (sem validação direta).
 */
const DEFAULT_RULES = [
  // ---------------------------------------------------------------- Jornada
  { key: 'max_daily_minutes', value: 600, type: 'number', category: 'Jornada', severity: 'bloqueio',
    label: 'Jornada diária máxima (minutos, incluindo extras)',
    description: 'Limite de minutos trabalhados no dia, já somadas as horas extras. CLT: 8h + 2h extras = 600 min.' },
  { key: 'max_weekly_minutes', value: 2520, type: 'number', category: 'Jornada', severity: 'alerta',
    label: 'Jornada semanal normal máxima (minutos)',
    description: 'EC 141/2026, art. 6º, I: a partir de 16/12/2026 a jornada normal não excede 42h semanais (2520 min). Contratos acima disso são limitados a este valor na geração.' },
  { key: 'ec141_40h_from_2027', value: true, type: 'boolean', category: 'Jornada', severity: 'info',
    label: 'Aplicar 40h semanais a partir de 16/12/2027 (EC 141)',
    description: 'EC 141/2026, art. 6º, II: um ano após a primeira etapa, a jornada normal passa a no máximo 40h semanais (2400 min). Ligado: o sistema troca o limite automaticamente nessa data.' },
  { key: 'max_daily_normal_minutes', value: 504, type: 'number', category: 'Jornada', severity: 'alerta',
    label: 'Jornada diária normal máxima (minutos, sem extras)',
    description: 'CF art. 7º, XIII (EC 141): 8h diárias (480 min). O art. 7º da EC permite que convenção ou acordo coletivo amplie a jornada diária para distribuir as 42h em 5 dias (8h24 = 504 min) até 15/12/2027. Sem convenção, use 480.' },
  { key: 'max_overtime_daily_minutes', value: 120, type: 'number', category: 'Jornada', severity: 'bloqueio',
    label: 'Horas extras máximas por dia (minutos)', description: 'CLT art. 59: até 2 horas extras diárias.' },
  { key: 'max_overtime_monthly_minutes', value: 2400, type: 'number', category: 'Jornada', severity: 'alerta',
    label: 'Horas extras máximas por mês (minutos)', description: 'Limite gerencial de horas extras por funcionário no mês.' },
  { key: 'min_break_over_6h', value: 60, type: 'number', category: 'Intervalos', severity: 'bloqueio',
    label: 'Intervalo mínimo para jornadas acima de 6h (minutos)', description: 'CLT art. 71: mínimo de 1 hora.' },
  { key: 'min_break_4_6h', value: 15, type: 'number', category: 'Intervalos', severity: 'bloqueio',
    label: 'Intervalo mínimo para jornadas entre 4h e 6h (minutos)', description: 'CLT art. 71 §1º: 15 minutos.' },
  { key: 'max_break_minutes', value: 120, type: 'number', category: 'Intervalos', severity: 'alerta',
    label: 'Intervalo máximo (minutos)', description: 'CLT art. 71: máximo de 2 horas, salvo acordo.' },
  { key: 'min_interjourney_rest_hours', value: 11, type: 'number', category: 'Intervalos', severity: 'bloqueio',
    label: 'Descanso mínimo entre jornadas (horas)', description: 'CLT art. 66: 11 horas consecutivas entre duas jornadas.' },
  { key: 'max_consecutive_work_days', value: 6, type: 'number', category: 'Folgas', severity: 'bloqueio',
    label: 'Máximo de dias consecutivos de trabalho',
    description: 'Garante o descanso semanal remunerado (DSR) dentro de cada período de 7 dias.' },
  { key: 'enforce_weekly_rest_by_type', value: true, type: 'boolean', category: 'Folgas', severity: 'alerta',
    label: 'Exigir as folgas semanais (repouso semanal remunerado)',
    description: 'Cada semana (seg–dom) deve ter o número de folgas do tipo de escala, nunca menos que o repouso semanal mínimo abaixo.' },
  { key: 'min_weekly_rest_days', value: 2, type: 'number', category: 'Folgas', severity: 'alerta',
    label: 'Repouso semanal mínimo (dias por semana)',
    description: 'CF art. 7º, XV (EC 141/2026, em vigor desde 16/12/2026): repouso semanal remunerado de 2 dias, um deles preferencialmente no domingo. Escalas 6x1 passam a ser geradas com 2 folgas.' },
  { key: 'max_consecutive_rest_days', value: 2, type: 'number', category: 'Folgas', severity: 'alerta',
    label: 'Máximo de folgas consecutivas',
    description: 'Evita blocos longos de folga (ex.: domingo + segunda + terça). Conta folgas, folgas de feriado e compensações; férias e afastamentos não contam.' },
  { key: 'check_store_hours', value: true, type: 'boolean', category: 'Jornada', severity: 'alerta',
    label: 'Horário do funcionário dentro do funcionamento da loja',
    description: 'A entrada não pode ser antes da abertura nem a saída depois do fechamento da filial naquele dia. O gerador ajusta os horários automaticamente.' },

  // ---------------------------------------------------------------- Domingos
  { key: 'sunday_comp_enabled', value: true, type: 'boolean', category: 'Domingos', severity: 'alerta',
    label: 'Domingo trabalhado exige folga antes e depois',
    description: 'Regra operacional da empresa: quem trabalha no domingo deve ter uma folga na janela anterior e outra na janela posterior ao domingo.' },
  { key: 'sunday_comp_before_days', value: 6, type: 'number', category: 'Domingos', severity: 'info',
    label: 'Janela da folga ANTERIOR ao domingo (dias)',
    description: 'A folga anterior deve ocorrer em até N dias antes do domingo trabalhado (6 = de segunda a sábado da mesma semana).' },
  { key: 'sunday_comp_after_days', value: 6, type: 'number', category: 'Domingos', severity: 'info',
    label: 'Janela da folga POSTERIOR ao domingo (dias)',
    description: 'A folga posterior deve ocorrer em até N dias após o domingo trabalhado (6 = de segunda a sábado da semana seguinte; 7 inclui o domingo seguinte).' },
  { key: 'max_consecutive_sundays', value: 2, type: 'number', category: 'Domingos', severity: 'bloqueio',
    label: 'Máximo de domingos trabalhados consecutivos',
    description: 'Lei 10.101/2000, art. 6º, parágrafo único (comércio): o repouso deve coincidir com o domingo ao menos uma vez a cada 3 semanas → máximo 2 domingos seguidos.' },
  { key: 'max_sundays_month', value: 3, type: 'number', category: 'Domingos', severity: 'alerta',
    label: 'Máximo de domingos trabalhados no mês por funcionário', description: 'Pode ser sobreposto no cadastro do funcionário.' },
  { key: 'sunday_history_weeks', value: 26, type: 'number', category: 'Domingos', severity: 'info',
    label: 'Histórico considerado no rodízio dominical (semanas)',
    description: 'O gerador prioriza quem trabalhou menos domingos neste período, equilibrando o rodízio.' },

  // ---------------------------------------------------------------- Feriados
  { key: 'holiday_comp_enabled', value: true, type: 'boolean', category: 'Feriados', severity: 'alerta',
    label: 'Feriado trabalhado gera folga compensatória',
    description: 'Lei 605/49: trabalho em feriado deve ser compensado com folga (ou pago em dobro).' },
  { key: 'holiday_comp_window_days', value: 30, type: 'number', category: 'Feriados', severity: 'info',
    label: 'Prazo para a folga compensatória do feriado (dias)', description: 'A folga compensatória deve ocorrer em até N dias.' },

  // ---------------------------------------------------------------- Geração automática
  { key: 'gen_allow_cross_branch', value: true, type: 'boolean', category: 'Geração automática', severity: 'info',
    label: 'Remanejar automaticamente entre filiais',
    description: 'Durante a geração, funcionários compartilhados podem ser alocados em outras filiais para cobrir déficits.' },
  { key: 'gen_allow_function_substitution', value: true, type: 'boolean', category: 'Geração automática', severity: 'info',
    label: 'Permitir cobertura por função compatível',
    description: 'Ex.: Subgerente cobre posto de Balconista quando faltar balconista (configurável em Funções).' },
  { key: 'gen_respect_preferences', value: true, type: 'boolean', category: 'Geração automática', severity: 'info',
    label: 'Respeitar preferências de turno e folga', description: 'Preferências individuais têm prioridade quando não comprometem a cobertura.' },
  { key: 'gen_keep_default_shift', value: true, type: 'boolean', category: 'Geração automática', severity: 'info',
    label: 'Manter o turno padrão do funcionário sempre que possível', description: 'Evita trocas de turno desnecessárias.' },
  { key: 'gen_fill_surplus_to_peak', value: true, type: 'boolean', category: 'Geração automática', severity: 'info',
    label: 'Distribuir excedentes no turno de maior movimento',
    description: 'Funcionários além do mínimo são colocados no turno com menor folga de cobertura.' },

  // ---------------------------------------------------------------- Dimensionamento
  { key: 'sim_absence_rate_percent', value: 3, type: 'number', category: 'Dimensionamento', severity: 'info',
    label: 'Taxa média de absenteísmo (%)', description: 'Atestados, faltas e afastamentos curtos considerados no dimensionamento.' },
  { key: 'sim_vacation_days_year', value: 30, type: 'number', category: 'Dimensionamento', severity: 'info',
    label: 'Dias de férias por ano', description: 'Usado para calcular a reserva técnica de férias.' },
  { key: 'sim_safety_margin_percent', value: 0, type: 'number', category: 'Dimensionamento', severity: 'info',
    label: 'Margem de segurança adicional (%)', description: 'Acréscimo opcional sobre a necessidade calculada.' },
];

module.exports = { DEFAULT_RULES };
