#pragma once
// Sockets, the same on Windows as elsewhere
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
inline void net_init() { static const int once = [] { WSADATA d; return WSAStartup(MAKEWORD(2, 2), &d); }(); (void)once; }
inline void net_close(int fd) { closesocket((SOCKET)fd); }
inline void net_nonblock(int fd) { u_long on = 1; ioctlsocket((SOCKET)fd, FIONBIO, &on); }
#else
#include <arpa/inet.h>
#include <csignal>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
inline void net_init() { signal(SIGPIPE, SIG_IGN); }                     // a browser that hangs up is not the end
inline void net_close(int fd) { close(fd); }
inline void net_nonblock(int fd) { fcntl(fd, F_SETFL, O_NONBLOCK); }
#endif
