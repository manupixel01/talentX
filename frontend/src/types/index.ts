export interface User {
  id: number;
  username: string;
  role: 'owner' | 'superadmin' | 'admin' | 'judge' | 'student' | 'tutor';
  departmentCode?: string;
  departmentName?: string;
  name: string;
  mustChangePassword: boolean;
}

export interface Student {
  id: number; user_id: number; student_id: string; prn: string;
  admission_number?: string; name: string; photo_url?: string | null;
  department_code?: string; department_name?: string; branch_code?: string; branch_name?: string; division?: string; semester?: number; gender?: string;
  date_of_birth?: string; phone?: string; email?: string;
  chest_number?: string; username: string; is_active: number;
  must_change_password: number; total_points?: number;
  rank?: number; event_count?: number;
}

export interface Admin {
  id: number; user_id: number; name: string;
  email?: string; phone?: string;
  username: string; is_active: number;
  must_change_password?: number;
  created_at?: string;
  updated_at?: string;
}

export interface Judge {
  id: number; user_id: number; name: string;
  email?: string; phone?: string;
  username: string; is_active: number;
  event_count?: number;
  assigned_events?: { id: number; name: string }[];
}

export interface Category {
  id: number; name: string; description?: string;
  color: string; icon: string; is_active: number;
}

export interface Event {
  id: number; name: string; category_id: number;
  category_name?: string; category_color?: string;
  date?: string; time?: string; venue?: string;
  max_participants: number;
  allowed_semesters?: number[];
  allowed_departments?: string[];
  status: 'upcoming' | 'ongoing' | 'completed' | 'cancelled';
  results_finalized: number;
  first_place_points: number; second_place_points: number;
  third_place_points: number; participation_points: number;
  judge_count?: number; participant_count?: number;
  is_registered?: boolean; registration_status?: string; approval_status?: 'pending' | 'approved' | 'rejected' | null; is_active: number;
  group_size?: number;
  is_submitted?: number | boolean;
}

export interface Registration {
  id: number; student_id: number; event_id: number; approval_status?: 'pending' | 'approved' | 'rejected';
  student_name?: string; prn?: string; chest_number?: string;
  department?: string; department_code?: string; department_name?: string; semester?: number;
  event_name?: string; category_name?: string; event_group_size?: number;
  date?: string; status: string; registered_at: string;
  group_reg_id?: number | null; team_name?: string | null; group_status?: string | null; group_leader_name?: string | null;
  withdrawal_request_id?: number | null;
  withdrawal_history?: Array<{
    id: number; status: 'pending' | 'approved' | 'rejected'; reason?: string | null;
    requested_at: string; decided_at?: string | null; rejection_reason?: string | null;
  }>;
}

export interface GroupMember {
  student_id: number;
  name: string;
  chest_number?: string;
  prn?: string;
  status: 'pending' | 'accepted' | 'declined';
}

export interface GroupRegistration {
  id: number;
  event_id: number;
  event_name?: string;
  event_date?: string;
  group_size?: number;
  category_name?: string;
  leader_student_id: number;
  leader_name?: string;
  leader_chest?: string;
  status: 'pending' | 'complete' | 'cancelled';
  members: GroupMember[];
  created_at: string;
  team_name?: string;
}

export interface GroupInvitation {
  member_id: number;
  group_id: number;
  event_id: number;
  event_name: string;
  event_date?: string;
  group_size: number;
  category_name: string;
  leader_name: string;
  leader_chest?: string;
  status: 'pending';
  invited_at: string;
  members: GroupMember[];
  team_name?: string;
}

export interface JudgeScore {
  judge_id: number; judge_name: string;
  score: number | null; submitted: boolean;
}

export interface ScoreEntry {
  student_id: number; student_name: string;
  chest_number?: string;
  judge_scores: JudgeScore[];
  avg_score: number | null;
}

export interface Result {
  id?: number; event_id: number; event_name?: string;
  category_name?: string; student_id: number;
  student_name?: string; chest_number?: string;
  final_score: number; position?: number;
  points_awarded: number; finalized: number;
}

export interface PointsEntry {
  student_id: number; student_name: string;
  chest_number?: string; class_course?: string;
  prn?: string; department_name?: string;
  arts_points: number; sports_points: number;
  track_points: number; total_points: number;
  rank?: number;
}

export interface Certificate {
  id: number; cert_id: string; verification_code?: string;
  status?: 'valid' | 'revoked'; revoked_at?: string | null; revoke_reason?: string | null;
  student_id: number;
  student_name?: string; prn?: string; chest_number?: string;
  event_id: number; event_name?: string;
  category_name?: string;
  student_photo_url?: string | null;
  cert_type: 'participation' | 'first' | 'second' | 'third' | 'special';
  issued_at: string; is_printed: number;
}

export interface AuditLog {
  id: number; user_id?: number; username?: string; actor_role?: string | null; event_id?: number | null;
  action: string; entity_type?: string;
  entity_id?: string; details?: string; change_data?: unknown; correction_reason?: string | null; created_at: string;
}

export interface SportsTeamMember {
  id: number;
  team_id: number;
  student_id: number;
  role: 'captain' | 'member';
  status: 'pending' | 'accepted' | 'rejected' | 'removed' | 'left';
  student_name: string;
  prn: string;
  chest_number?: string;
  department_code?: string;
  semester?: number;
  invited_at: string;
  responded_at?: string;
}

export interface SportsTeam {
  id: number;
  name: string;
  sport: string;
  department_code: string;
  department_name: string;
  captain_student_id: number;
  captain_name: string;
  captain_prn: string;
  captain_chest?: string;
  max_members: number;
  allow_member_leave: boolean;
  status: 'active' | 'inactive';
  member_count: number;
  pending_count: number;
  my_role?: 'captain' | 'member';
  members: SportsTeamMember[];
  created_at: string;
}

export interface TeamInvitation {
  member_id: number;
  team_id: number;
  team_name: string;
  sport: string;
  department_code: string;
  department_name: string;
  max_members: number;
  member_count: number;
  captain_name: string;
  captain_prn: string;
  captain_chest?: string;
  invited_at: string;
  status: 'pending';
}

export interface TournamentTeamStanding {
  id: number;
  tournament_id: number;
  team_id: number;
  team_name: string;
  department_code: string;
  captain_name?: string;
  seed?: number;
  matches_played: number;
  wins: number;
  draws: number;
  losses: number;
  goals_for: number;
  goals_against: number;
  goal_difference: number;
  points: number;
}

export interface TournamentMatch {
  id: number;
  tournament_id: number;
  tournament_name?: string;
  sport?: string;
  format?: string;
  round_number: number;
  round_name: string;
  match_number: number;
  team_a_id?: number | null;
  team_b_id?: number | null;
  team_a_name?: string | null;
  team_a_dept?: string | null;
  team_b_name?: string | null;
  team_b_dept?: string | null;
  score_a?: number | null;
  score_b?: number | null;
  winner_team_id?: number | null;
  winner_name?: string | null;
  is_draw: number;
  match_date?: string | null;
  match_time?: string | null;
  venue?: string | null;
  official_id?: number | null;
  official_name?: string | null;
  resolved_official_name?: string | null;
  status: 'scheduled' | 'live' | 'completed' | 'bye' | 'cancelled';
  next_match_id?: number | null;
  next_slot?: 'A' | 'B' | null;
}

export interface Tournament {
  id: number;
  name: string;
  sport: string;
  format: 'knockout' | 'league';
  department_scope: string[];
  start_date?: string | null;
  end_date?: string | null;
  venue?: string | null;
  status: 'draft' | 'registration_open' | 'ongoing' | 'completed' | 'cancelled';
  max_teams: number;
  win_points: number;
  draw_points: number;
  loss_points: number;
  winner_team_id?: number | null;
  winner_team_name?: string | null;
  winner_department?: string | null;
  runner_up_team_id?: number | null;
  runner_up_team_name?: string | null;
  team_count?: number;
  match_count?: number;
  completed_match_count?: number;
  teams?: TournamentTeamStanding[];
  standings?: TournamentTeamStanding[];
  matches?: TournamentMatch[];
  created_at: string;
}

export interface AppNotification {
  id: number;
  user_id: number;
  type: string;
  title: string;
  message: string;
  link?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  is_read: number;
  created_at: string;
}

export interface DashboardData {
  totalStudents?: number; totalDepartments?: number; totalAdmins?: number;
  totalJudges?: number; totalEvents?: number;
  artEvents?: number; sportsEvents?: number; trackEvents?: number;
  upcomingEvents?: any; completedEvents?: number; certificatesIssued?: number;
  totalTournaments?: number; ongoingTournaments?: number; completedTournaments?: number;
  totalTeams?: number; totalTeamMembers?: number;
  recentActivity?: AuditLog[];
  topStudents?: PointsEntry[];
  eventsByCategory?: { name: string; count: number }[];
  assignedEvents?: Event[];
  assignedMatches?: TournamentMatch[];
  pendingScores?: number;
  submittedCount?: number;
  profile?: Student;
  registeredEventsCount?: number;
  registrationsSummary?: { approved: number; pending: number; rejected: number; total: number };
  results?: Result[];
  totalPoints?: number;
  rank?: number;
  certificatesCount?: number;
  studentsByDepartment?: { name: string; count: number }[];
  studentsBySemester?: { name: string; count: number }[];
  departmentParticipation?: any[];
  teamStats?: any[];
  tournamentStandings?: any[];
  upcomingMatches?: any[];
  myTeams?: any[];
  pendingTeamInvitations?: any[];
  personalActivity?: { kind: string; title: string; detail: string; timestamp: string }[];
  departmentCode?: string;
  departmentName?: string;
  pendingStudentApprovals?: number;
  departmentRegistrations?: number;
  departmentPoints?: number;
  departmentTeams?: any[];
  departmentTournaments?: any[];
  participatingStudents?: any[];
}
