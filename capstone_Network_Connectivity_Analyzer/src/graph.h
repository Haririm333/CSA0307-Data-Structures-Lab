#ifndef GRAPH_H
#define GRAPH_H

#include <stdbool.h>
#include "hashtable.h"

#define MAX_NAME_LEN 32
#define MAX_TYPE_LEN 16

typedef struct EdgeNode {
    int to;
    int cost;
    int base_latency;
    int jitter;
    int capacity;
    bool active;
    struct EdgeNode* next;
} EdgeNode;

typedef struct Vertex {
    int id;
    char name[MAX_NAME_LEN];
    char type[MAX_TYPE_LEN];
    bool is_monitor;
    int degree;
    EdgeNode* head;
    bool active;
} Vertex;

typedef struct Graph {
    int num_vertices;
    int capacity;
    Vertex* vertices;
    HashTable* name_map;
} Graph;

Graph* graph_create(int initial_capacity);
void graph_free(Graph* g);
int graph_add_vertex(Graph* g, const char* name);
int graph_find_vertex(const Graph* g, const char* name);
int graph_find_vertex_with_stats(const Graph* g, const char* name, int* out_bucket, int* out_steps);
void graph_set_vertex_meta(Graph* g, const char* name, const char* type, bool is_monitor);
bool graph_add_edge(Graph* g, const char* name_a, const char* name_b, int cost);
bool graph_add_edge_full(Graph* g, const char* name_a, const char* name_b, int cost, int base_latency, int jitter, int capacity);
bool graph_has_edge(const Graph* g, int u, int v);
bool graph_remove_edge(Graph* g, const char* name_a, const char* name_b);
Graph* graph_load_from_file(const char* filepath);
bool graph_save_to_file(const Graph* g, const char* filepath);
void graph_sort_edges(Graph* g);
int graph_get_active_degree(const Graph* g, int u);

#endif
