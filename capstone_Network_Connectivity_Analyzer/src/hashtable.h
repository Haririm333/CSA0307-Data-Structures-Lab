#ifndef HASHTABLE_H
#define HASHTABLE_H

#include <stdbool.h>

#define HT_KEY_MAX 32

typedef struct HashEntry {
    char key[HT_KEY_MAX];
    int value;
    struct HashEntry* next;
} HashEntry;

typedef struct HashTable {
    int bucket_count;
    int size;
    int collisions;
    HashEntry** buckets;
} HashTable;

unsigned int ht_hash(const char* key, int bucket_count);
HashTable* ht_create(int bucket_count);
void ht_free(HashTable* ht);
bool ht_insert(HashTable* ht, const char* key, int value);
int ht_lookup(const HashTable* ht, const char* key, int* out_bucket, int* out_steps);
bool ht_remove(HashTable* ht, const char* key);
int ht_max_chain_len(const HashTable* ht);

#endif
