package multiplayer

import (
	"errors"
	"time"

	"github.com/shivang991/DashDevil2D/apps/server/accounts"
)

func (s *Server) Start() error {
	if s.config.Accounts != nil && !s.config.Diagnostic {
		if err := s.config.Accounts.RecoverRaces(s.config.Now()); err != nil {
			return err
		}
		s.activityDone = make(chan struct{})
		go s.recordPlayActivity()
	}
	s.chatDone = make(chan struct{})
	s.sweepDone = make(chan struct{})
	s.historyDone = make(chan struct{})
	go s.chatHistoryLoop()
	go s.historyLoop()
	go s.sweep()
	return nil
}
func (s *Server) Close() {
	s.closeOnce.Do(func() {
		close(s.stop)
		if s.chatDone != nil {
			<-s.chatDone
		}
		if s.activityDone != nil {
			<-s.activityDone
		}
		if s.historyDone != nil {
			<-s.historyDone
		}
		if s.sweepDone != nil {
			<-s.sweepDone
		}
		s.flushChatRounds()
		if !s.flushHistory() {
			s.config.Logger.Error("race_history_shutdown_pending")
		}
	})
}
func (s *Server) NowUs() uint64                  { return s.nowUs() }
func (s *Server) AvatarCleanup() <-chan struct{} { return s.avatarCleanup }

// Coalesce input transitions so the simulation never waits on the session database.
func (s *Server) recordPlayActivity() {
	defer close(s.activityDone)
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-s.stop:
			s.flushPlayActivity()
			return
		case <-ticker.C:
			s.flushPlayActivity()
		}
	}
}

func (s *Server) flushPlayActivity() {
	s.mu.Lock()
	if len(s.browserActivity) == 0 {
		s.mu.Unlock()
		return
	}
	activity := s.browserActivity
	s.browserActivity = make(map[string]time.Time)
	s.mu.Unlock()
	s.config.Auth.Lock()
	defer s.config.Auth.Unlock()
	for id, at := range activity {
		expires, err := s.config.Accounts.RecordActivity(id, at)
		if err == nil {
			s.RefreshSession(id, expires)
		} else if !errors.Is(err, accounts.ErrSession) {
			s.config.Logger.Error("session_activity", "error", err)
			s.mu.Lock()
			if s.browserActivity[id].Before(at) {
				s.browserActivity[id] = at
			}
			s.mu.Unlock()
		}
	}
}
